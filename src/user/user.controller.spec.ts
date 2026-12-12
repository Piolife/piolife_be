import { Test, TestingModule } from '@nestjs/testing';
import {
  HttpException,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { EmailService } from '../services/email/email.sevice';
import { PresenceGateway } from './presence.gateway';
import { UserRole } from './enum/user.enum';

const mockPresenceGateway = { server: { emit: jest.fn() } };

describe('UserController – loginUser', () => {
  let controller: UserController;

  const hashedPassword = bcrypt.hashSync('Password123!', 10);

  const verifiedUser: any = {
    _id: 'user-1',
    email: 'ada@example.com',
    role: UserRole.CLIENT,
    isVerified: true,
    password: hashedPassword,
    firstName: 'Ada',
  };

  const userSvc = {
    findUserByEmail: jest.fn(),
    setUserOnlineStatus: jest.fn().mockResolvedValue(undefined),
  };

  const jwtSvc = {
    sign: jest.fn().mockReturnValue('signed.jwt.token'),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UserController],
      providers: [
        { provide: UserService, useValue: userSvc },
        { provide: JwtService, useValue: jwtSvc },
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('test_secret') } },
        { provide: EmailService, useValue: { sendConfirmationEmail: jest.fn() } },
        { provide: PresenceGateway, useValue: mockPresenceGateway },
      ],
    }).compile();

    controller = module.get<UserController>(UserController);
  });

  afterEach(() => jest.clearAllMocks());

  it('throws UnauthorizedException on wrong password', async () => {
    userSvc.findUserByEmail.mockResolvedValue(verifiedUser);

    await expect(
      controller.loginUser({
        email: 'ada@example.com',
        password: 'WrongPassword!',
        role: UserRole.CLIENT,
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when role does not match', async () => {
    const practitionerUser = { ...verifiedUser, role: UserRole.MEDICAL_PRACTITIONER };
    userSvc.findUserByEmail.mockResolvedValue(practitionerUser);

    await expect(
      controller.loginUser({
        email: 'ada@example.com',
        password: 'Password123!',
        role: UserRole.CLIENT, // mismatched
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('throws 403 and sends OTP when account is not verified', async () => {
    const unverifiedUser = { ...verifiedUser, isVerified: false };
    userSvc.findUserByEmail.mockResolvedValue(unverifiedUser);
    jwtSvc.sign.mockReturnValue('otp-token');

    const promise = controller.loginUser({
      email: 'ada@example.com',
      password: 'Password123!',
      role: UserRole.CLIENT,
    });

    await expect(promise).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
  });

  it('returns login response with JWT token on successful login', async () => {
    userSvc.findUserByEmail.mockResolvedValue(verifiedUser);
    jwtSvc.sign.mockReturnValue('signed.jwt.token');

    const result = await controller.loginUser({
      email: 'ada@example.com',
      password: 'Password123!',
      role: UserRole.CLIENT,
    });

    // Token is nested inside result.user (stream token is also generated)
    expect(result).toMatchObject({
      message: 'Login successful',
      user: expect.objectContaining({ token: 'signed.jwt.token', id: 'user-1' }),
    });
    expect(userSvc.setUserOnlineStatus).toHaveBeenCalledWith('user-1', true);
  });
});
