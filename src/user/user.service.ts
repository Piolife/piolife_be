/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable prefer-const */
import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from './Schema/user.schema';
import { UserRole, BLOCKED_STATUSES } from './enum/user.enum';
import { CreateUserDto } from './dto/user.dto';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { JwtService } from '@nestjs/jwt';
import { EmailService } from 'src/services/email/email.sevice';
import { WalletService } from 'src/wallet/wallet.service';
import { TransactionType } from 'src/wallet/schema/wallet.schema';
import { SnowflakeIdGenerator } from 'utils/idGenerator';
import { getDistanceFromLatLonInKm } from 'utils/haversine';
import { UpdateUserDto } from './dto/update-user.dto';
import { SettingsService } from 'src/settings/settings.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

const snowflakeIdGenerator = new SnowflakeIdGenerator();

// Fields never returned in public listings (doctors, nearby pharmacies and labs)
const PUBLIC_PROFILE_EXCLUDE =
  '-password -bankDetails -fcmToken -googleId -email -phoneNumber -alternativePhoneNumber -alternatePhoneNumber';

@Injectable()
export class UserService {
  private readonly logger = new Logger(UserService.name);
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => WalletService))
    private readonly walletService: WalletService,
    // private readonly walletService: WalletService,
    private emailService: EmailService,
    @Inject(CACHE_MANAGER)
    private cacheManager: Cache,
    private readonly settingsService: SettingsService,
  ) {}

  async createUser(
    createUserDto: CreateUserDto,
  ): Promise<{ message: string; token: string; otp: string }> {
    let {
      email,
      role,
      password,
      phoneNumber,
      profilePicture,
      degreeCertificate,
      currentPracticeLicense,
      referralCode,
    } = createUserDto;

    // Normalize
    email = email.toLowerCase().trim();
    phoneNumber = phoneNumber.trim();
    const normalizedRole = role?.toString().trim().toLowerCase();
    if (!Object.values(UserRole).includes(normalizedRole as UserRole)) {
      throw new BadRequestException('Invalid role specified.');
    }

    // Check if user already exists
    const existingUser = await this.userModel.findOne({ role, email }).exec();
    if (existingUser) {
      throw new ConflictException(
        'User with this email already exists for the selected role.',
      );
    }

    // Role-based validation — only enforce fields required at signup time.
    // Profile fields (gender, specialty, bankDetails, location, etc.) are
    // collected later via PATCH /users/:id (progressive onboarding).
    const validationRules = {
      [UserRole.CLIENT]: {
        prohibitedFields: [
          'bankDetails',
          'degreeCertificate',
          'currentPracticeLicense',
          'specialty',
          'hospitalName',
          'officerInCharge',
          'languageProficiency',
        ],
        requiredFields: ['firstName', 'lastName'],
      },
      [UserRole.MEDICAL_PRACTITIONER]: {
        prohibitedFields: [
          'hospitalName',
          'officerInCharge',
        ],
        requiredFields: ['firstName', 'lastName'],
      },
      [UserRole.EMERGENCY_SERVICES]: {
        prohibitedFields: [
          'firstName',
          'lastName',
          'specialty',
          'languageProficiency',
          'gender',
          'maritalStatus',
          'dateOfBirth',
        ],
        requiredFields: ['hospitalName', 'officerInCharge'],
      },
      [UserRole.PHAMACY_SERVICES]: {
        prohibitedFields: [],
        requiredFields: ['pharmacyName', 'officerInCharge'],
      },
      [UserRole.MEDICAL_LAB_SERVICES]: {
        prohibitedFields: [],
        requiredFields: ['medicalLabName', 'officerInCharge'],
      },
    };

    const rules = validationRules[role];
    if (rules) {
      for (const field of rules.prohibitedFields || []) {
        if (createUserDto[field]) {
          throw new BadRequestException(
            `${field.replace(/([A-Z])/g, ' $1')} is not required for this role.`,
          );
        }
      }

      for (const field of rules.requiredFields || []) {
        if (!createUserDto[field]) {
          throw new BadRequestException(
            `${field.replace(/([A-Z])/g, ' $1')} is required.`,
          );
        }
      }

    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // Generate unique username (this will now be used as referral code)
    let username: string;

    if (
      role === UserRole.PHAMACY_SERVICES ||
      role === UserRole.MEDICAL_LAB_SERVICES ||
      role === UserRole.EMERGENCY_SERVICES
    ) {
      const facilityId = this.generateFacilityId(createUserDto, role);
      username = facilityId;
    } else {
      username = await this.generateUniqueUsername(
        createUserDto.firstName,
        createUserDto.lastName,
        createUserDto.phoneNumber,
        normalizedRole as UserRole,
      );
    }

    // Create user
    const user = new this.userModel({
      _id: snowflakeIdGenerator.generate(),
      ...createUserDto,
      username,
      email,
      phoneNumber,
      password: hashedPassword,
      profilePicture,
      degreeCertificate,
      currentPracticeLicense,
      policyAgreement:
        role === UserRole.MEDICAL_PRACTITIONER
          ? true
          : createUserDto.policyAgreement,
    });

    let createdUser: typeof user;
    try {
      createdUser = await user.save();
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException(
          'An account with this email already exists.',
        );
      }
      throw err;
    }

    // Handle referral
    if (referralCode) await this.payReferralBonus(referralCode);

    // OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const otpToken = this.jwtService.sign(
      { userId: createdUser._id, otp },
      {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: '30m',
      },
    );

    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    const otpLink = `${frontendUrl}/api/signup/verify-email?token=${encodeURIComponent(otpToken)}&otp=${encodeURIComponent(otp)}`;

    this.emailService
      .sendConfirmationEmail(createdUser.email, createUserDto.firstName, otp, otpLink)
      .catch((err) => this.logger.error('Confirmation email failed', err?.message));
    await this.walletService.createWallet(createdUser._id);

    // PRD: 200 PioCoins signup bonus for every new user
    if (role === UserRole.CLIENT) {
      await this.walletService.credit(createdUser._id, 200, 'Welcome bonus — 200 PioCoins', TransactionType.WELCOME_BONUS);
    }

    return {
      message: 'Account created successfully. Please verify your email.',
      token: otpToken,
      otp,
    };
  }

  private generateFacilityId(
    createUserDto: CreateUserDto,
    role: UserRole,
  ): string {
    const {
      stateOfResidence,
      phoneNumber,
      localGovernmentArea,
      alternativePhoneNumber,
      ward,
      pharmacyName,
      medicalLabName,
    } = createUserDto;

    const stateCode = stateOfResidence?.slice(0, 2).toUpperCase() || '';
    const phoneSuffix = phoneNumber?.slice(-4) || '';
    const altPhoneSuffix = alternativePhoneNumber?.slice(-4) || '';
    const lga = localGovernmentArea?.replace(/\s+/g, '')?.toLowerCase() || '';
    const wardName = ward?.replace(/\s+/g, '')?.toLowerCase() || '';
    const name =
      role === UserRole.PHAMACY_SERVICES
        ? pharmacyName?.replace(/\s+/g, '')?.toLowerCase() || ''
        : medicalLabName?.replace(/\s+/g, '')?.toLowerCase() || '';

    return `${stateCode}${phoneSuffix}${lga}${altPhoneSuffix}${wardName}${name}`;
  }

  private async generateUniqueUsername(
    firstName: string,
    lastName?: string,
    phoneNumber?: string,
    role?: UserRole,
  ): Promise<string> {
    const first4 = (firstName ?? '').trim().toLowerCase().slice(0, 4);
    const last6Phone = (phoneNumber ?? '').replace(/\D/g, '').slice(-6);
    const last2 = (lastName ?? '').trim().toLowerCase().slice(0, 2);

    let base: string;
    if (role === UserRole.MEDICAL_PRACTITIONER) {
      // PRD: DR + last 6 digits of mobile + first 3 letters of first name
      const first3 = (firstName ?? '').trim().toUpperCase().slice(0, 3);
      base = `DR${last6Phone}${first3}`;
    } else {
      // PRD: first 4 letters of first name + last 6 digits of mobile + first 2 letters of last name
      base = `${first4}${last6Phone}${last2}`;
    }

    // Ensure uniqueness by appending counter if collision
    let username = base;
    let counter = 1;
    while ((await this.userModel.exists({ username })) !== null) {
      username = `${base}${counter}`;
      counter++;
    }
    return username;
  }

  async verifyEmail(token?: string, otp?: string): Promise<any> {
    if (!token) {
      throw new BadRequestException('Token is required');
    }
    if (!otp) {
      throw new BadRequestException('OTP is required');
    }

    try {
      const secret = this.configService.get<string>('JWT_SECRET');
      if (!secret) {
        throw new BadRequestException('JWT secret is not configured');
      }

      // Verify the token
      const decoded = this.jwtService.verify(token, { secret });
      const user = await this.userModel.findById(decoded.userId).exec();

      if (!user) {
        throw new BadRequestException('User not found');
      }

      if (user.isVerified) {
        throw new BadRequestException('Email already verified');
      }

      // If OTP is provided (via a form), validate it
      if (otp && otp !== decoded.otp) {
        throw new BadRequestException('Invalid OTP');
      }
      user.isVerified = true;
      await user.save();

      this.logger.log(`Email verified successfully for user: ${user.email}`);
      return {
        message: 'Email verified successfully',
        userId: user._id,
      };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      this.logger.error('Error verifying token or OTP', error);
      throw new BadRequestException('Invalid or expired token');
    }
  }

  async resendVerificationOtp(
    email: string,
  ): Promise<{ message: string; otpToken: string }> {
    const user = await this.userModel.findOne({
      email: { $regex: new RegExp(`^${email}$`, 'i') },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (user.isVerified) {
      throw new BadRequestException('Email already verified');
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const otpToken = this.jwtService.sign(
      { userId: user._id, otp },
      {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: '30m',
      },
    );

    const frontendUrl = this.configService.get<string>('FRONTEND_URL');
    const otpLink = `${frontendUrl}/api/signup/verify-email?token=${encodeURIComponent(otpToken)}&otp=${encodeURIComponent(otp)}`;

    await this.emailService.sendConfirmationEmail(
      user.email,
      user.firstName,
      otp,
      otpLink,
    );

    return { message: 'Verification code resent', otpToken };
  }

  // async findUserByEmail(email: string): Promise<User> {
  //   const user = await this.userModel
  //     .findOne({ email: { $regex: new RegExp(`^${email}$`, 'i') } })
  //     .exec();
  //   if (!user) {
  //     throw new NotFoundException(`User with email ${email} not found`);
  //   }
  //   return user;
  // }
  async findUserByEmail(email: string, role: UserRole): Promise<User> {
    const user = await this.userModel
      .findOne({
        email: { $regex: new RegExp(`^${email}$`, 'i') },
        role,
      })
      .exec();

    if (!user) {
      throw new NotFoundException(
        `User with email ${email} and role ${role} not found`,
      );
    }

    return user;
  }

  async login({ email }: { email: string }): Promise<any> {
    const userExists = await this.userModel.findOne({
      email: { $regex: new RegExp(`^${email}$`, 'i') },
    });

    if (!userExists) {
      return { message: 'User not found' };
    } else {
      return userExists;
    }
  }

  async logout(userId: string): Promise<{ message: string }> {
    const user = await this.userModel.findById(userId);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    user.isOnline = false;
    await user.save();

    return { message: 'Logout successful, user marked as offline' };
  }

  async setUserOnlineStatus(userId: string, isOnline: boolean) {
    await this.userModel.findByIdAndUpdate(userId, {
      isOnline,
      lastSeen: new Date(),
    });
  }

  async requestPasswordReset(
    email: string,
    role?:
      | 'client'
      | 'medical_practitioner'
      | 'emergency_services'
      | 'real_estate_services'
      | 'insurance_services',
  ): Promise<{ message: string }> {
    if (!role) {
      throw new BadRequestException('Role is required');
    }

    const user = await this.userModel.findOne({
      email: { $regex: new RegExp(`^${email}$`, 'i') },
      role,
    } as any);

    if (!user) {
      throw new NotFoundException(
        'User does not have an account with this role',
      );
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const otpHash = await bcrypt.hash(otp, 10);

    // cache-manager v7 expects TTL in milliseconds as a plain number
    await (this.cacheManager as any).set(`otp:${user._id}`, otpHash, 600 * 1000);

    try {
      await this.emailService.SendResetPassword(user.email, otp, '');
    } catch (emailError) {
      this.logger.error(`Failed to send reset email to ${user.email}:`, emailError);
      throw new Error('Could not send password reset email. Please try again later.');
    }

    return { message: 'OTP sent to your email address' };
  }

  // async verifyResetOtp(email: string, otp: string): Promise<{ token: string }> {
  //   const user = await this.userModel.findOne({
  //     email: { $regex: new RegExp(`^${email}$`, 'i') },
  //   });

  //   if (!user) throw new NotFoundException('User not found');

  //   const storedOtpHash = await (this.cacheManager as any).get(
  //     `otp:${user._id}`,
  //   );
  //   if (!storedOtpHash) throw new BadRequestException('OTP expired or invalid');

  //   const isValid = await bcrypt.compare(otp, storedOtpHash);
  //   if (!isValid) throw new BadRequestException('Incorrect OTP');

  //   // Remove used OTP
  //   await (this.cacheManager as any).del(`otp:${user._id}`);

  //   // Issue short-lived token (e.g., 15 mins) to reset password
  //   const token = this.jwtService.sign(
  //     { userId: user._id },
  //     { expiresIn: '15m' },
  //   );

  //   return { token };
  // }
  async verifyResetOtp(
    email: string,
    otp: string,
    role:
      | 'client'
      | 'medical_practitioner'
      | 'emergency_services'
      | 'real_estate_services'
      | 'insurance_services',
  ): Promise<{ token: string }> {
    if (!role) {
      throw new BadRequestException('Role is required');
    }

    const user = await this.userModel.findOne({
      email: email.toLowerCase(), // assumes you store lowercase emails
      role,
    } as any);

    if (!user) throw new NotFoundException('User not found with this role');

    const storedOtpHash = await (this.cacheManager as any).get(
      `otp:${user._id}`,
    );
    if (!storedOtpHash) throw new BadRequestException('OTP expired or invalid');

    const isValid = await bcrypt.compare(otp, storedOtpHash);
    if (!isValid) throw new BadRequestException('Incorrect OTP');

    // Remove used OTP
    await (this.cacheManager as any).del(`otp:${user._id}`);

    // Issue short-lived token (purpose claim is safer!)
    const token = this.jwtService.sign(
      { userId: user._id, role, purpose: 'reset_password' },
      { expiresIn: '15m' },
    );

    return { token };
  }

  async resetPassword(
    token: string,
    password: string,
    confirmPassword: string,
  ): Promise<{ message: string }> {
    if (password !== confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    try {
      const decoded = this.jwtService.verify(token);
      const user = await this.userModel.findById(decoded.userId);

      if (!user) throw new NotFoundException('User not found');

      user.password = await bcrypt.hash(password, 10);
      await user.save();

      return { message: 'Password has been reset successfully' };
    } catch (error) {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    if (!userId || !currentPassword || !newPassword) {
      throw new BadRequestException('All fields are required');
    }
    if (newPassword.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters');
    }
    const user = await this.userModel.findById(userId).select('+password');
    if (!user) throw new NotFoundException('User not found');

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) throw new BadRequestException('Current password is incorrect');

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();
    return { message: 'Password changed successfully' };
  }

  async getUserById(userId: string): Promise<User> {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    const user = await this.userModel
      .findById(userId)
      .select('-password')
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Ensure bankDetails is properly parsed
    if (user.bankDetails && typeof user.bankDetails === 'string') {
      try {
        user.bankDetails = JSON.parse(user.bankDetails);
      } catch (error) {
        throw new InternalServerErrorException('Invalid bank details format');
      }
    }

    return user;
  }

  async findAllMedicalPractitioners(languages?: string[]): Promise<User[]> {
    const query: any = { role: 'medical_practitioner', status: { $nin: BLOCKED_STATUSES } };

    if (languages?.length) {
      query.languageProficiency = { $in: languages };
    }

    return this.userModel.find(query).select(PUBLIC_PROFILE_EXCLUDE).exec();
  }

  async findNearbySpecializedUsers(
    coords: { latitude: number; longitude: number } | undefined,
    radiusKm = 50,
    rolesToInclude: UserRole[] = [
      UserRole.PHAMACY_SERVICES,
      UserRole.MEDICAL_LAB_SERVICES,
    ],
  ): Promise<(User & { distance?: number })[]> {
    const users = await this.userModel
      .find({ role: { $in: rolesToInclude }, status: { $nin: BLOCKED_STATUSES } })
      .select(PUBLIC_PROFILE_EXCLUDE)
      .exec();

    // No location: list every facility of the role, alphabetically
    if (!coords) {
      return users
        .map((user) => user.toObject())
        .sort((a: any, b: any) =>
          String(a.pharmacyName ?? a.medicalLabName ?? '').localeCompare(
            String(b.pharmacyName ?? b.medicalLabName ?? ''),
          ),
        );
    }

    const nearbyUsers: (User & { distance: number })[] = [];

    for (const user of users) {
      if (
        typeof user.latitude !== 'number' ||
        typeof user.longitude !== 'number'
      )
        continue;

      const distance = getDistanceFromLatLonInKm(
        coords.latitude,
        coords.longitude,
        user.latitude,
        user.longitude,
      );

      if (distance <= radiusKm) {
        nearbyUsers.push({ ...user.toObject(), distance });
      }
    }

    nearbyUsers.sort((a, b) => a.distance - b.distance);

    return nearbyUsers;
  }

  async updateUser(
    userId: string,
    updateUserDto: UpdateUserDto,
  ): Promise<User> {
    const updatedUser = await this.userModel
      .findByIdAndUpdate(userId, updateUserDto, {
        new: true,
        runValidators: true,
      })
      .select('-password');

    if (!updatedUser) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return updatedUser;
  }

  /**
   * Credits whoever owns `referralCode` (their username) with the referral
   * bonus admin has set, and counts the referral. Unknown codes are ignored;
   * a bonus of 0 still counts the referral but pays nothing.
   */
  async payReferralBonus(referralCode: string) {
    const referrer = await this.userModel.findOne({ username: referralCode });
    if (!referrer) return;

    const { referralBonus } = await this.settingsService.get();
    if (referralBonus > 0) {
      await this.walletService.credit(
        referrer._id as any,
        referralBonus,
        `Referral bonus — ${referralBonus} PioCoins`,
        TransactionType.REFERRAL_BONUS,
      );
    }
    referrer.referralCount = (referrer.referralCount || 0) + 1;
    await referrer.save();
  }

  /** GET /users/:id/referral — used by referral.tsx and (tabs)/refer.tsx */
  async getReferralInfo(userId: string) {
    const user = await this.userModel
      .findById(userId)
      .select('referralCode referralCount username')
      .lean();

    if (!user) throw new NotFoundException('User not found');

    // What was actually paid: the bonus amount can change over time
    const wallet: any = await this.walletService.getWalletByUserId(userId).catch(() => null);
    const referralEarnings = (wallet?.transactions ?? [])
      .filter((t: any) => t.type === TransactionType.REFERRAL_BONUS)
      .reduce((sum: number, t: any) => sum + (t.amount ?? 0), 0);
    const { referralBonus } = await this.settingsService.get();

    return {
      referralCode: user.referralCode ?? user.username ?? '',
      referralCount: user.referralCount ?? 0,
      referralEarnings,
      referralBonus,
    };
  }

  async findOrCreateGoogleUser(payload: {
    email: string;
    firstName: string;
    lastName: string;
    googleId: string;
    picture?: string;
    role: string;
  }): Promise<UserDocument> {
    // Check existing account by googleId first, then email+role
    let user = await this.userModel.findOne({ googleId: payload.googleId });

    if (!user) {
      user = await this.userModel.findOne({
        email: { $regex: new RegExp(`^${payload.email}$`, 'i') },
        role: payload.role,
      });
    }

    if (user) {
      if (!user.googleId) {
        user.googleId = payload.googleId;
        await user.save();
      }
      return user;
    }

    // Create new user — Google has already verified the email
    const username = await this.generateUniqueUsername(
      payload.firstName,
      payload.lastName,
      '',
      payload.role as UserRole,
    );

    const newUser = await this.userModel.create({
      _id: snowflakeIdGenerator.generate(),
      email: payload.email.toLowerCase(),
      firstName: payload.firstName,
      lastName: payload.lastName,
      role: payload.role,
      googleId: payload.googleId,
      username,
      isVerified: true,
      password: await bcrypt.hash(`google_${payload.googleId}_${Date.now()}`, 10),
      ...(payload.picture && { profilePicture: payload.picture }),
    });

    await this.walletService.createWallet(newUser._id);

    if (payload.role === UserRole.CLIENT) {
      await this.walletService.credit(newUser._id, 200, 'Welcome bonus — 200 PioCoins', TransactionType.WELCOME_BONUS);
    }

    return newUser;
  }
}
