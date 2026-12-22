/* eslint-disable prettier/prettier */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-enum-comparison */
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBody,
  ApiQuery,
  ApiConsumes,
  ApiParam,
} from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  UnauthorizedException,
  UsePipes,
  ValidationPipe,
  UseInterceptors,
  Param,
  HttpCode,
  HttpStatus,
  HttpException,
  Patch,
  UseGuards,
  Req,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { UserService } from './user.service';
import { CreateUserDto, LoginDto, LogoutDto } from './dto/user.dto';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { User } from './Schema/user.schema';
import { EmailService } from 'src/services/email/email.sevice';
import { PresenceGateway } from './presence.gateway';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserRole, blockedStatusMessage } from './enum/user.enum';
import { StreamChat } from 'stream-chat';

// role.type.ts
export type Role =
  | 'client'
  | 'medical_practitioner'
  | 'emergency_services'
  | 'real_estate_services'
  | 'insurance_services';

const SEARCHABLE_FACILITY_ROLES: UserRole[] = [
  UserRole.PHAMACY_SERVICES,
  UserRole.MEDICAL_LAB_SERVICES,
];

// Fields a user may never set on their own profile
const PROTECTED_PROFILE_FIELDS = ['role', 'email', 'password', 'username', 'status'];

const isSelfOrAdmin = (req: any, userId: string): boolean =>
  req.user?.userId?.toString() === userId || req.user?.role === UserRole.ADMIN;

// Admin accounts are created directly in the database, never through signup
const assertPublicRole = (role?: string) => {
  const normalized = role?.toString().trim().toLowerCase();
  if (normalized === UserRole.ADMIN) {
    throw new BadRequestException('Invalid role specified.');
  }
};

@ApiTags(' User Auth')
@Controller('users')
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private emailService: EmailService,
    private readonly presenceGateway: PresenceGateway,
  ) {}

  @Get('verify-email')
  @ApiOperation({ summary: 'Verify user email' })
  @ApiQuery({
    name: 'token',
    required: false,
    description: 'Verification token',
  })
  @ApiQuery({ name: 'otp', required: false, description: 'One-Time Password' })
  async verifyEmail(
    @Query('token') token?: string,
    @Query('otp') otp?: string,
  ): Promise<any> {
    return this.userService.verifyEmail(token, otp);
  }

  @Post('resend-verification')
  @ApiOperation({ summary: 'Resend email verification OTP' })
  @ApiResponse({
    status: 200,
    description: 'Verification OTP resent successfully',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', example: 'admin@example.com' },
      },
    },
  })
  @HttpCode(HttpStatus.OK)
  async resendVerification(@Body('email') email: string) {
    return this.userService.resendVerificationOtp(email);
  }

  @Get('medical-practitioners')
  async getMedicalPractitioners(
    @Query('languages') languages?: string | string[],
  ): Promise<User[]> {
    const languageList = Array.isArray(languages)
      ? languages
      : languages
        ? [languages]
        : [];

    return this.userService.findAllMedicalPractitioners(languageList);
  }

  @Get('nearby-specialized')
  @ApiOperation({ summary: 'Get users with specific roles within a radius' })
  @ApiQuery({
    name: 'lat',
    type: Number,
    description: 'Latitude',
    required: true,
  })
  @ApiQuery({
    name: 'lng',
    type: Number,
    description: 'Longitude',
    required: true,
  })
  @ApiQuery({
    name: 'radius',
    type: Number,
    description: 'Radius in kilometers',
    required: false,
    example: 50,
  })
  @ApiResponse({
    status: 200,
    description: 'List of nearby specialized users',
    type: [User],
  })
  @ApiResponse({ status: 400, description: 'Invalid query parameters' })
  @ApiResponse({ status: 404, description: 'No users found' })
  async getNearbySpecializedUsers(
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('radius') radius: string = '50',
    @Query('role') role?: string,
  ) {
    const radiusKm = parseFloat(radius);
    if (isNaN(radiusKm) || radiusKm <= 0) {
      throw new BadRequestException('Invalid radius');
    }

    // Location is optional: without it every facility of the role is listed
    let coords: { latitude: number; longitude: number } | undefined;
    if (lat !== undefined || lng !== undefined) {
      const latitude = parseFloat(lat ?? '');
      const longitude = parseFloat(lng ?? '');
      if (isNaN(latitude) || isNaN(longitude)) {
        throw new BadRequestException('Invalid lat or lng');
      }
      coords = { latitude, longitude };
    }

    // Only facilities can be searched — never clients, doctors or admins
    let rolesToInclude: UserRole[] = [...SEARCHABLE_FACILITY_ROLES];
    if (role) {
      const trimmedRole = role.trim().toLowerCase() as UserRole;
      if (!SEARCHABLE_FACILITY_ROLES.includes(trimmedRole)) {
        throw new BadRequestException(
          `Invalid role. Must be one of: ${SEARCHABLE_FACILITY_ROLES.join(', ')}`,
        );
      }
      rolesToInclude = [trimmedRole];
    }

    return this.userService.findNearbySpecializedUsers(coords, radiusKm, rolesToInclude);
  }

  // @UseGuards(JwtAuthGuard)
  // ── Referral info ── must be declared BEFORE :id to avoid route shadowing ──
  @Get(':id/referral')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Get referral code, count and earnings for a user' })
  @ApiParam({ name: 'id', required: true })
  async getReferralInfo(@Param('id') id: string) {
    return this.userService.getReferralInfo(id);
  }

  @Get(':id')
  // @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a user by ID' })
  @ApiParam({ name: 'id', required: true, description: 'User ID' })
  @ApiResponse({
    status: 200,
    description: 'User retrieved successfully',
    type: User,
  })
  @ApiResponse({ status: 400, description: 'Invalid User ID' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @UseGuards(AuthGuard('jwt'))
  async getUser(@Param('id') id: string, @Req() req: any): Promise<User> {
    const user = await this.userService.getUserById(id);
    if (isSelfOrAdmin(req, id)) return user;

    // Other users may see a public profile, never bank or device details
    const publicProfile: any =
      typeof (user as any).toObject === 'function' ? (user as any).toObject() : { ...user };
    delete publicProfile.bankDetails;
    delete publicProfile.fcmToken;
    return publicProfile;
  }

  @Post('create')
  @ApiOperation({ summary: 'Create a new user' })
  @ApiResponse({ status: 201, description: 'User created successfully' })
  @ApiResponse({ status: 400, description: 'Failed to create user' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'profileImage', maxCount: 1 },
      { name: 'degreeCertificate', maxCount: 1 },
      { name: 'currentPracticeLicense', maxCount: 1 },
    ]),
  )
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        firstName: { type: 'string' },
        lastName: { type: 'string' },
        otherName: { type: 'string', nullable: true },
        email: { type: 'string', format: 'email' },
        password: { type: 'string' },
        role: {
          type: 'string',
          enum: [
            'client',
            'medical_practitioner',
            'emergency_services',
            'real_estate_services',
            'insurance_services',
          ],
        },
        gender: { type: 'string', nullable: true },
        dateOfBirth: { type: 'string', format: 'date', nullable: true },
        maritalStatus: { type: 'string', nullable: true },
        countryOfOrigin: { type: 'string', nullable: true },
        phoneNumber: { type: 'string', nullable: true },
        stateOfOrigin: { type: 'string', nullable: true },
        countryOfResidence: { type: 'string', nullable: true },
        stateOfResidence: { type: 'string', nullable: true },
        profileImage: { type: 'string', format: 'binary', nullable: true },
        degreeCertificate: { type: 'string', format: 'binary', nullable: true },
        currentPracticeLicense: {
          type: 'string',
          format: 'binary',
          nullable: true,
        },
        bankDetails: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              bankName: { type: 'string' },
              accountName: { type: 'string' },
              accountNumber: { type: 'string' },
            },
          },
          nullable: true,
        },
        languageProficiency: {
          type: 'array',
          items: { type: 'string' },
          nullable: true,
          description: 'List of languages the user is proficient in',
        },
        specialty: {
          type: 'string',
          nullable: true,
          description:
            'Specialization of the user (required for medical practitioners)',
        },
      },
      required: ['firstName', 'lastName', 'email', 'password', 'role'],
    },
  })
  @ApiResponse({
    status: 201,
    description: 'User created successfully',
    schema: {
      example: {
        message: 'Account created successfully. Please verify your email.',
        token: 'your-jwt-token',
        otp: '123456',
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Bad request or validation error' })
  @ApiResponse({ status: 409, description: 'User already exists' })
  async createUser(@Body() createUserDto: CreateUserDto) {
    assertPublicRole(createUserDto.role);
    return this.userService.createUser(createUserDto);
  }

  @Post('login')
  @ApiOperation({ summary: 'User login' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({
    status: 401,
    description: 'Invalid credentials or unverified account',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', format: 'email' },
        password: { type: 'string' },
        role: { type: 'string', enum: ['client', 'medical_practitioner'] },
      },
    },
  })
  @UsePipes(new ValidationPipe({ whitelist: true }))
  async loginUser(@Body() loginDto: LoginDto & { role: string }) {
    const email = loginDto.email.trim();
    const password = loginDto.password;
    const role = loginDto.role;
    const user = await this.userService.findUserByEmail(
      email,
      role as UserRole,
    );

    if (!user) {
      throw new UnauthorizedException(
        'No account found for this user, please signup',
      );
    }

    if (user.role !== role) {
      throw new UnauthorizedException(
        `Invalid email or password for selected role`,
      );
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      throw new UnauthorizedException('Invalid Credentials');
    }

    // Banned accounts and accounts being deleted can't sign in
    const blocked = blockedStatusMessage(user.status);
    if (blocked) throw new ForbiddenException(blocked);

    if (!user.isVerified) {
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const otpToken = this.jwtService.sign(
        { userId: user._id, otp },
        {
          secret: this.configService.get<string>('JWT_SECRET'),
          expiresIn: '30m',
        },
      );

      await this.emailService.sendConfirmationEmail(
        user.email,
        user.firstName,
        otp,
        otpToken,
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.FORBIDDEN,
          message:
            'Account not verified. A new verification code has been sent to your email.',
          otpToken,
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // ✅ Set user online and notify others
    await this.userService.setUserOnlineStatus(user._id, true);
    this.presenceGateway.server.emit('userStatusChanged', {
      userId: user._id,
      isOnline: true,
    });

    const token = this.jwtService.sign(
      {
        user_id: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
      },
      {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: '24h',
      },
    );

    const streamClient = StreamChat.getInstance(
      this.configService.get<string>('STREAM_API_KEY') || 'fvct7vwrd7ps',
      this.configService.get<string>('STREAM_API_SECRET'),
    );
    const streamToken = streamClient.createToken(user._id);
    return {
      message: 'Login successful',
      user: {
        id: user._id,
        token,
        streamToken,
        isVerified: user.isVerified,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        otherName: user.otherName,
        username: user.username,
        phoneNumber: user.phoneNumber,
        alternatePhoneNumber: user.alternatePhoneNumber,
        maritalStatus: user.maritalStatus,
        gender: user.gender,
        dateOfBirth: user.dateOfBirth,
        countryOfOrigin: user.countryOfOrigin,
        stateOfOrigin: user.stateOfOrigin,
        countryOfResidence: user.countryOfResidence,
        stateOfResidence: user.stateOfResidence,
        profilePicture: user.profilePicture,
        role: user.role,
        status: user.status,
        bankDetails: user.bankDetails,
        languageProficiency: user.languageProficiency,
        specialty: user.specialty,
        ward: user.ward,
        localGovernmentArea: user.localGovernmentArea,
        hospitalName: user.hospitalName,
        officerInCharge: user.officerInCharge,
        twoFactorEnabled: user.twoFactorEnabled,
        degreeCertificate: user.degreeCertificate,
        currentPracticeLicense: user.currentPracticeLicense,
        policyAgreement: user.policyAgreement,
        referralCode: user.referralCode,
        referralCount: user.referralCount,
        isOnline: true,
        phamacyName: user.pharmacyName,
        medicalLabName: user.medicalLabName,
      },
    };
  }

  @ApiOperation({ summary: 'Logout user' })
  @ApiBody({ type: LogoutDto })
  @ApiResponse({ status: 200, description: 'User logged out successfully' })
  @ApiResponse({ status: 400, description: 'Invalid user ID' })
  @Post('logout')
  async logout(@Body() body: LogoutDto) {
    return this.userService.logout(body.userId);
  }

  @Post('google-auth')
  @ApiOperation({ summary: 'Sign in or sign up with Google' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['idToken'],
      properties: {
        idToken: { type: 'string', description: 'Google ID token from client' },
        role: { type: 'string', default: 'client' },
      },
    },
  })
  async googleAuth(@Body() body: { idToken: string; role?: string }) {
    const { OAuth2Client } = await import('google-auth-library');
    const clientId = this.configService.get<string>('GOOGLE_CLIENT_ID');
    const client = new OAuth2Client(clientId);

    let googlePayload: any;
    try {
      const ticket = await client.verifyIdToken({
        idToken: body.idToken,
        audience: clientId,
      });
      googlePayload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Invalid or expired Google token');
    }

    if (!googlePayload?.email) {
      throw new UnauthorizedException('Google token is missing email');
    }

    const role = body.role || 'client';
    assertPublicRole(role);

    const user = await this.userService.findOrCreateGoogleUser({
      email: googlePayload.email,
      firstName: googlePayload.given_name || googlePayload.name?.split(' ')[0] || 'User',
      lastName: googlePayload.family_name || googlePayload.name?.split(' ').slice(1).join(' ') || '',
      googleId: googlePayload.sub,
      picture: googlePayload.picture,
      role,
    });

    const blocked = blockedStatusMessage((user as any).status);
    if (blocked) throw new ForbiddenException(blocked);

    const token = this.jwtService.sign(
      { user_id: user._id, username: user.username, email: user.email, role: user.role },
      { secret: this.configService.get<string>('JWT_SECRET'), expiresIn: '24h' },
    );

    const streamClient = StreamChat.getInstance(
      this.configService.get<string>('STREAM_API_KEY') || 'fvct7vwrd7ps',
      this.configService.get<string>('STREAM_API_SECRET'),
    );
    const streamToken = streamClient.createToken(user._id);

    await this.userService.setUserOnlineStatus(user._id, true);
    this.presenceGateway.server.emit('userStatusChanged', { userId: user._id, isOnline: true });

    return {
      message: 'Google sign-in successful',
      user: {
        id: user._id,
        token,
        streamToken,
        isVerified: true,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        otherName: user.otherName,
        username: user.username,
        phoneNumber: user.phoneNumber,
        gender: user.gender,
        dateOfBirth: user.dateOfBirth,
        profilePicture: user.profilePicture,
        role: user.role,
        referralCode: user.referralCode,
        referralCount: user.referralCount,
        specialty: user.specialty,
        ward: user.ward,
        localGovernmentArea: user.localGovernmentArea,
        stateOfResidence: user.stateOfResidence,
        isOnline: true,
      },
    };
  }
  @Post('request-password-reset')
  @ApiOperation({ summary: 'Request a password reset' })
  @ApiResponse({
    status: 200,
    description: 'Password reset OTP sent successfully',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', example: 'admin@example.com' },
        role: { type: 'string', example: 'client' },
      },
    },
  })
  @HttpCode(HttpStatus.OK)
  async requestReset(
    @Body() body: { email: string; role: 'client' | 'medical_practitioner' },
  ) {
    return this.userService.requestPasswordReset(body.email, body.role);
  }

  @Post('verify-reset-otp')
  @ApiOperation({ summary: 'Verify password reset OTP' })
  @ApiResponse({ status: 200, description: 'OTP verified successfully' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', example: 'email@example.com' },
        otp: { type: 'string', example: '123456' },
        role: { type: 'string', example: '123456' },
      },
    },
  })
  async verifyResetOtp(
    @Body('email') email: string,
    @Body('otp') otp: string,
    @Body('role') role: Role,
  ) {
    return this.userService.verifyResetOtp(email, otp, role);
  }

  @Post('reset-password')
  @ApiOperation({ summary: 'Reset password' })
  @ApiResponse({ status: 200, description: 'Password reset successfully' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        token: { type: 'string', example: 'jwt-token-here' },
        password: { type: 'string', example: 'NewStrongPassword123!' },
        confirmPassword: { type: 'string', example: 'NewStrongPassword123!' },
      },
    },
  })
  async resetPassword(
    @Body('token') resetToken: string,
    @Body('password') password: string,
    @Body('confirmPassword') confirmPassword: string,
  ) {
    return this.userService.resetPassword(
      resetToken,
      password,
      confirmPassword,
    );
  }

  @Post('change-password')
  @ApiOperation({ summary: 'Change password for logged-in user' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        userId: { type: 'string' },
        currentPassword: { type: 'string' },
        newPassword: { type: 'string' },
      },
    },
  })
  async changePassword(
    @Body('userId') userId: string,
    @Body('currentPassword') currentPassword: string,
    @Body('newPassword') newPassword: string,
  ) {
    return this.userService.changePassword(userId, currentPassword, newPassword);
  }

  @Patch(':id')
  @ApiParam({ name: 'id', description: 'User ID' })
  @ApiBody({ type: UpdateUserDto })
  @ApiResponse({ status: 200, description: 'User updated', type: User })
  @ApiResponse({ status: 404, description: 'User not found' })
  @UseGuards(AuthGuard('jwt'))
  async updateUser(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @Req() req: any,
  ): Promise<User> {
    if (!isSelfOrAdmin(req, id)) throw new ForbiddenException('Access denied.');

    // Identity and access fields cannot be changed through a profile update:
    // role and email go through admin, password through change/reset-password.
    const update: any = { ...updateUserDto };
    for (const field of PROTECTED_PROFILE_FIELDS) delete update[field];
    return this.userService.updateUser(id, update);
  }

  @Patch(':id/fcm-token')
  @UseGuards(AuthGuard('jwt'))
  async updateFcmToken(
    @Param('id') id: string,
    @Body('fcmToken') fcmToken: string,
    @Req() req: any,
  ) {
    if (!isSelfOrAdmin(req, id)) throw new ForbiddenException('Access denied.');
    if (!fcmToken) return { message: 'no token provided' };
    await this.userService.updateUser(id, { fcmToken } as any);
    return { message: 'FCM token saved' };
  }
}
