// Access rules for the user endpoints: who may read and change an account,
// and which roles may be created through public signup.
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { EmailService } from '../services/email/email.sevice';
import { PresenceGateway } from './presence.gateway';
import { UserRole } from './enum/user.enum';

const req = (userId: string, role: string = UserRole.CLIENT) => ({ user: { userId, role } }) as any;

describe('UserController – access rules', () => {
  let controller: UserController;

  const storedUser = {
    _id: 'user-1',
    firstName: 'Ada',
    email: 'ada@example.com',
    bankDetails: [{ accountNumber: '0123456789', bankName: 'GTBank' }],
    fcmToken: 'device-token',
  };

  const userSvc = {
    getUserById: jest.fn(),
    updateUser: jest.fn(),
    createUser: jest.fn(),
    findNearbySpecializedUsers: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UserController],
      providers: [
        { provide: UserService, useValue: userSvc },
        { provide: JwtService, useValue: { sign: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: EmailService, useValue: { sendConfirmationEmail: jest.fn() } },
        { provide: PresenceGateway, useValue: { server: { emit: jest.fn() } } },
      ],
    }).compile();

    controller = module.get<UserController>(UserController);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    userSvc.getUserById.mockResolvedValue({ ...storedUser, toObject: () => ({ ...storedUser }) });
    userSvc.updateUser.mockImplementation(async (_id: string, dto: any) => dto);
  });

  describe('GET /users/:id', () => {
    it('returns the full record to the account owner', async () => {
      const result: any = await controller.getUser('user-1', req('user-1'));
      expect(result.bankDetails).toEqual(storedUser.bankDetails);
    });

    it('returns the full record to an admin', async () => {
      const result: any = await controller.getUser('user-1', req('admin-1', UserRole.ADMIN));
      expect(result.bankDetails).toEqual(storedUser.bankDetails);
    });

    it('hides bank and device details from other users', async () => {
      const result: any = await controller.getUser('user-1', req('user-2'));
      expect(result.firstName).toBe('Ada');
      expect(result.bankDetails).toBeUndefined();
      expect(result.fcmToken).toBeUndefined();
    });
  });

  describe('PATCH /users/:id', () => {
    it("rejects a change to someone else's account", async () => {
      await expect(
        controller.updateUser('user-1', { bankDetails: [] } as any, req('attacker')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(userSvc.updateUser).not.toHaveBeenCalled();
    });

    it('lets the owner update their profile', async () => {
      await controller.updateUser('user-1', { firstName: 'Adaeze' } as any, req('user-1'));
      expect(userSvc.updateUser).toHaveBeenCalledWith('user-1', { firstName: 'Adaeze' });
    });

    it('never lets the owner change their role, email, password, username or status', async () => {
      await controller.updateUser(
        'user-1',
        {
          firstName: 'Ada',
          role: UserRole.ADMIN,
          email: 'new@example.com',
          password: 'plain',
          username: 'taken',
          status: 'active',
        } as any,
        req('user-1'),
      );
      expect(userSvc.updateUser).toHaveBeenCalledWith('user-1', { firstName: 'Ada' });
    });

    it('lets an admin update another account', async () => {
      await controller.updateUser('user-1', { firstName: 'Ada' } as any, req('admin-1', UserRole.ADMIN));
      expect(userSvc.updateUser).toHaveBeenCalledWith('user-1', { firstName: 'Ada' });
    });
  });

  describe('PATCH /users/:id/fcm-token', () => {
    it("rejects setting another user's push token", async () => {
      await expect(
        controller.updateFcmToken('user-1', 'stolen', req('attacker')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(userSvc.updateUser).not.toHaveBeenCalled();
    });
  });

  describe('POST /users/create', () => {
    it.each(['admin', 'ADMIN', ' Admin '])('rejects signup with role %p', async (role) => {
      await expect(
        controller.createUser({ email: 'x@example.com', role } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(userSvc.createUser).not.toHaveBeenCalled();
    });

    it('allows signup with a public role', async () => {
      userSvc.createUser.mockResolvedValue({ message: 'ok' });
      await controller.createUser({ email: 'x@example.com', role: UserRole.CLIENT } as any);
      expect(userSvc.createUser).toHaveBeenCalled();
    });
  });

  describe('GET /users/nearby-specialized', () => {
    it('lists all facilities of the role when no location is given', async () => {
      userSvc.findNearbySpecializedUsers.mockResolvedValue([]);
      const result = await controller.getNearbySpecializedUsers(undefined, undefined, '50', 'pharmacy_services');
      expect(userSvc.findNearbySpecializedUsers).toHaveBeenCalledWith(undefined, 50, ['pharmacy_services']);
      expect(result).toEqual([]);
    });

    it('searches around the given location', async () => {
      userSvc.findNearbySpecializedUsers.mockResolvedValue([]);
      await controller.getNearbySpecializedUsers('6.5', '3.4', '25', 'medical_lab_services');
      expect(userSvc.findNearbySpecializedUsers).toHaveBeenCalledWith(
        { latitude: 6.5, longitude: 3.4 },
        25,
        ['medical_lab_services'],
      );
    });

    it.each(['client', 'admin', 'medical_practitioner'])('refuses to list %s accounts', async (role) => {
      await expect(
        controller.getNearbySpecializedUsers('6.5', '3.4', '50', role),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(userSvc.findNearbySpecializedUsers).not.toHaveBeenCalled();
    });

    it('rejects a malformed location', async () => {
      await expect(
        controller.getNearbySpecializedUsers('abc', '3.4', '50'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
