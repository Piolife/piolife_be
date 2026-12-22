import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { UserService } from './user.service';
import { User } from './Schema/user.schema';
import { WalletService } from '../wallet/wallet.service';
import { EmailService } from '../services/email/email.sevice';
import { UserRole } from './enum/user.enum';
import { SettingsService } from '../settings/settings.service';
import { TransactionType } from '../wallet/schema/wallet.schema';

// A Mongoose query mock that supports both .exec() and direct await
const queryOf = (value: any) => ({
  exec: jest.fn().mockResolvedValue(value),
  then: (res: any, rej: any) => Promise.resolve(value).then(res, rej),
  catch: (rej: any) => Promise.resolve(value).catch(rej),
});

describe('UserService', () => {
  let service: UserService;

  const hashedPassword = '$2a$10$abc123hashed'; // bcrypt hash placeholder (not used in these tests)

  const mockUser = {
    _id: 'user-123',
    email: 'patient@example.com',
    role: UserRole.CLIENT,
    isVerified: true,
    password: hashedPassword,
    firstName: 'Ada',
    isOnline: false,
    save: jest.fn().mockResolvedValue(undefined),
  };

  const userModel = {
    findOne: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn().mockResolvedValue(undefined),
    find: jest.fn(),
  };

  const walletService = {
    createWallet: jest.fn().mockResolvedValue(undefined),
    credit: jest.fn().mockResolvedValue(undefined),
    getWalletByUserId: jest.fn(),
  };
  const settingsService = { get: jest.fn().mockResolvedValue({ referralBonus: 10 }) };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: getModelToken(User.name), useValue: userModel },
        {
          provide: JwtService,
          useValue: {
            sign: jest.fn().mockReturnValue('mock.jwt.token'),
            verify: jest.fn().mockReturnValue({ userId: 'user-123', otp: '123456' }),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('test_secret') },
        },
        {
          provide: WalletService,
          useValue: walletService,
        },
        { provide: SettingsService, useValue: settingsService },
        {
          provide: EmailService,
          useValue: {
            sendConfirmationEmail: jest.fn().mockResolvedValue(undefined),
            SendResetPassword: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: CACHE_MANAGER,
          useValue: { set: jest.fn(), get: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── findUserByEmail ───────────────────────────────────────────────────────

  describe('findUserByEmail', () => {
    it('returns a user when the email + role match', async () => {
      userModel.findOne.mockReturnValue(queryOf(mockUser));

      const result = await service.findUserByEmail('patient@example.com', UserRole.CLIENT);
      expect(result).toEqual(mockUser);
      expect(userModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ role: UserRole.CLIENT }),
      );
    });

    it('throws NotFoundException when no user exists for that email+role', async () => {
      userModel.findOne.mockReturnValue(queryOf(null));

      await expect(
        service.findUserByEmail('ghost@example.com', UserRole.CLIENT),
      ).rejects.toThrow(NotFoundException);
    });

    it('is case-insensitive for email lookup', async () => {
      userModel.findOne.mockReturnValue(queryOf(mockUser));

      const result = await service.findUserByEmail('PATIENT@EXAMPLE.COM', UserRole.CLIENT);
      expect(result).toEqual(mockUser);
      // Confirm a regex was used (case-insensitive match)
      const calledFilter = userModel.findOne.mock.calls[0][0];
      expect(calledFilter.email).toHaveProperty('$regex');
    });
  });

  // ── login (used by Socket gateway to check if user exists) ───────────────

  describe('login', () => {
    it('returns the user document when the email is found', async () => {
      // login() uses findOne without .exec()
      userModel.findOne.mockResolvedValue(mockUser);

      const result = await service.login({ email: 'patient@example.com' });
      expect(result).toEqual(mockUser);
    });

    it('returns a not-found message object for an unknown email', async () => {
      userModel.findOne.mockResolvedValue(null);

      const result = await service.login({ email: 'nobody@example.com' });
      expect(result).toEqual({ message: 'User not found' });
    });
  });

  // ── logout ────────────────────────────────────────────────────────────────

  describe('logout', () => {
    it('sets isOnline=false and returns success message', async () => {
      const userDoc = { ...mockUser, isOnline: true, save: jest.fn().mockResolvedValue(undefined) };
      userModel.findById.mockResolvedValue(userDoc);

      const result = await service.logout('user-123');
      expect(userDoc.isOnline).toBe(false);
      expect(userDoc.save).toHaveBeenCalled();
      expect(result).toEqual({ message: 'Logout successful, user marked as offline' });
    });

    it('throws NotFoundException for an unknown userId', async () => {
      userModel.findById.mockResolvedValue(null);

      await expect(service.logout('ghost-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('public listings', () => {
    const PRIVATE = ['-password', '-bankDetails', '-fcmToken', '-email', '-phoneNumber'];
    const facility = (fields: object) => ({ ...fields, toObject: () => ({ ...fields }) });
    let selected = '';
    const listing = (docs: any[]) =>
      userModel.find.mockReturnValue({
        select: (fields: string) => {
          selected = fields;
          return { exec: () => Promise.resolve(docs) };
        },
      });

    it('never returns bank details, push tokens or contact details for nearby facilities', async () => {
      listing([]);
      await service.findNearbySpecializedUsers(undefined, 50, ['pharmacy_services' as any]);
      for (const field of PRIVATE) expect(selected).toContain(field);
    });

    it('never returns private fields in the doctor listing', async () => {
      listing([]);
      await service.findAllMedicalPractitioners();
      for (const field of PRIVATE) expect(selected).toContain(field);
    });

    it('without a location lists every facility alphabetically', async () => {
      listing([facility({ pharmacyName: 'Zeta' }), facility({ pharmacyName: 'Alpha' })]);
      const result: any[] = await service.findNearbySpecializedUsers(undefined, 50, ['pharmacy_services' as any]);
      expect(result.map((r) => r.pharmacyName)).toEqual(['Alpha', 'Zeta']);
    });

    it('with a location keeps only facilities inside the radius, nearest first', async () => {
      listing([
        facility({ pharmacyName: 'Far', latitude: 9.0, longitude: 7.5 }), // Abuja
        facility({ pharmacyName: 'Near', latitude: 6.6, longitude: 3.35 }), // Lagos
        facility({ pharmacyName: 'NoLocation' }),
      ]);
      const result: any[] = await service.findNearbySpecializedUsers(
        { latitude: 6.5, longitude: 3.4 },
        50,
        ['pharmacy_services' as any],
      );
      expect(result.map((r) => r.pharmacyName)).toEqual(['Near']);
    });
  });

  // ── referral bonus (amount set by admin) ──────────────────────────────────
  describe('referral bonus', () => {
    const referrer = () => ({ _id: 'ref-1', referralCount: 2, save: jest.fn().mockResolvedValue(undefined) });

    it('pays the amount admin has set, not a fixed 10', async () => {
      const r = referrer();
      userModel.findOne.mockResolvedValueOnce(r);
      settingsService.get.mockResolvedValueOnce({ referralBonus: 250 });

      await service.payReferralBonus('ADAC000001CL');

      expect(userModel.findOne).toHaveBeenCalledWith({ username: 'ADAC000001CL' });
      expect(walletService.credit).toHaveBeenCalledWith('ref-1', 250, 'Referral bonus — 250 PioCoins', TransactionType.REFERRAL_BONUS);
      expect(r.referralCount).toBe(3);
      expect(r.save).toHaveBeenCalled();
    });

    it('a bonus of 0 counts the referral but pays nothing', async () => {
      const r = referrer();
      userModel.findOne.mockResolvedValueOnce(r);
      settingsService.get.mockResolvedValueOnce({ referralBonus: 0 });

      await service.payReferralBonus('ADAC000001CL');

      expect(walletService.credit).not.toHaveBeenCalled();
      expect(r.referralCount).toBe(3);
    });

    it('ignores an unknown referral code', async () => {
      userModel.findOne.mockResolvedValueOnce(null);
      await service.payReferralBonus('NOBODY');
      expect(walletService.credit).not.toHaveBeenCalled();
    });

    it('earnings are what was actually paid, even after the amount changed', async () => {
      userModel.findById.mockReturnValueOnce({
        select: () => ({ lean: () => Promise.resolve({ username: 'ada', referralCount: 3 }) }),
      });
      walletService.getWalletByUserId.mockResolvedValueOnce({
        transactions: [
          { type: TransactionType.REFERRAL_BONUS, amount: 10 },
          { type: TransactionType.REFERRAL_BONUS, amount: 10 },
          { type: TransactionType.REFERRAL_BONUS, amount: 250 },
          { type: TransactionType.DEPOSIT, amount: 5000 },
        ],
      });
      settingsService.get.mockResolvedValueOnce({ referralBonus: 250 });

      expect(await service.getReferralInfo('u1')).toEqual({
        referralCode: 'ada',
        referralCount: 3,
        referralEarnings: 270,
        referralBonus: 250,
      });
    });

    it('a user with no wallet yet shows 0 earnings instead of an error', async () => {
      userModel.findById.mockReturnValueOnce({
        select: () => ({ lean: () => Promise.resolve({ username: 'new', referralCount: 0 }) }),
      });
      walletService.getWalletByUserId.mockRejectedValueOnce(new NotFoundException());

      const info = await service.getReferralInfo('u2');
      expect(info.referralEarnings).toBe(0);
    });
  });
});
