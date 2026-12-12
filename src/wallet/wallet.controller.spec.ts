import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { User } from '../user/Schema/user.schema';
import { Wallet } from './schema/wallet.schema';
import { Consultations } from '../sessions/schema/consultations.schema';
import { Payout } from './schema/payout.schema';

// Helper: builds a minimal Express-like req with a JWT user payload
const req = (userId: string) => ({ user: { userId } });

describe('WalletController – IDOR & business rules', () => {
  let controller: WalletController;

  const walletSvc = {
    getWalletBalance: jest.fn().mockResolvedValue({ balance: 5000, loanBalance: 0 }),
    getTransactionHistorys: jest.fn().mockResolvedValue([]),
    debit: jest.fn().mockResolvedValue(undefined),
    credit: jest.fn().mockResolvedValue(undefined),
    addTransaction: jest.fn().mockResolvedValue(undefined),
    deposit: jest.fn().mockResolvedValue({ success: true }),
    getWalletByUserId: jest.fn().mockResolvedValue({ balance: 0 }),
  };

  const userModel = {
    findById: jest.fn().mockReturnValue({ _id: 'user-123', bankDetails: null }),
    updateOne: jest.fn().mockResolvedValue(undefined),
  };
  // findOneAndUpdate returns the updated wallet, or null when the balance
  // condition fails
  const walletModel = { findOneAndUpdate: jest.fn() };
  const consultationModel = { findById: jest.fn() };
  const payoutModel = {
    exists: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ _id: 'payout-1' }),
    find: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WalletController],
      providers: [
        { provide: WalletService, useValue: walletSvc },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(Consultations.name), useValue: consultationModel },
        { provide: getModelToken(Payout.name), useValue: payoutModel },
      ],
    }).compile();

    controller = module.get<WalletController>(WalletController);
  });

  afterEach(() => jest.clearAllMocks());
  beforeEach(() => {
    payoutModel.exists.mockResolvedValue(null);
    payoutModel.create.mockResolvedValue({ _id: 'payout-1' });
  });

  // ── Balance ──────────────────────────────────────────────────────────────

  describe('GET :userId/balance', () => {
    it('owner receives their own balance', async () => {
      walletSvc.getWalletBalance.mockResolvedValue({ balance: 5000, loanBalance: 0 });
      const result = await controller.getWalletBalance('user-123', req('user-123'));
      expect(result).toEqual({ balance: 5000, loanBalance: 0 });
    });

    it('throws ForbiddenException when userId does not match JWT (IDOR)', async () => {
      await expect(
        controller.getWalletBalance('user-123', req('attacker-999')),
      ).rejects.toThrow(ForbiddenException);
    });

    it('ForbiddenException message is generic, not informative', async () => {
      await expect(
        controller.getWalletBalance('user-123', req('attacker-999')),
      ).rejects.toMatchObject({ message: 'Access denied.' });
    });
  });

  // ── Transactions ─────────────────────────────────────────────────────────

  describe('GET :userId/transactions (alt route)', () => {
    it('owner can read their transactions', async () => {
      walletSvc.getTransactionHistorys.mockResolvedValue([{ amount: 100, type: 'credit' }]);
      const result = await controller.getTransactionsAlt('user-123', req('user-123'));
      expect(Array.isArray(result)).toBe(true);
    });

    it('throws ForbiddenException for a cross-user read (IDOR)', async () => {
      await expect(
        controller.getTransactionsAlt('user-123', req('attacker-999')),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ── Deduct ───────────────────────────────────────────────────────────────

  describe('POST :userId/deduct', () => {
    it('owner can deduct when balance is sufficient', async () => {
      walletSvc.getWalletBalance
        .mockResolvedValueOnce({ balance: 5000, loanBalance: 0 }) // first call: check balance
        .mockResolvedValueOnce({ balance: 4900, loanBalance: 0 }); // second call: return updated

      const result = await controller.deductFromWallet(
        'user-123',
        { amount: 100, description: 'Consultation' },
        req('user-123'),
      );
      expect(result).toMatchObject({ success: true, newBalance: 4900 });
    });

    it('throws ForbiddenException when attacker targets a different user wallet (IDOR)', async () => {
      await expect(
        controller.deductFromWallet('victim-456', { amount: 100 }, req('attacker-999')),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws BadRequestException for a zero amount', async () => {
      await expect(
        controller.deductFromWallet('user-123', { amount: 0 }, req('user-123')),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when balance is insufficient', async () => {
      walletSvc.getWalletBalance.mockResolvedValueOnce({ balance: 50, loanBalance: 0 });
      await expect(
        controller.deductFromWallet('user-123', { amount: 5000 }, req('user-123')),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── Withdrawal ───────────────────────────────────────────────────────────

  describe('POST :userId/withdraw', () => {
    it('owner can request a withdrawal, which is taken out of the balance', async () => {
      walletModel.findOneAndUpdate.mockResolvedValueOnce({ balance: 4000 });
      const result = await controller.requestWithdrawal(
        'user-123',
        { amount: 1000 },
        req('user-123'),
      );
      expect(result).toMatchObject({ success: true, amount: 1000 });
      expect(walletModel.findOneAndUpdate).toHaveBeenCalledWith(
        { userId: 'user-123', balance: { $gte: 1000 } },
        expect.objectContaining({
          $inc: { balance: -1000 },
          $push: { transactions: expect.objectContaining({ type: 'withdrawal', status: 'pending' }) },
        }),
        { new: true },
      );
    });

    it('refuses a payout larger than the balance (so earnings cannot be requested twice)', async () => {
      walletModel.findOneAndUpdate.mockResolvedValueOnce(null);
      await expect(
        controller.requestWithdrawal('user-123', { amount: 999999 }, req('user-123')),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws ForbiddenException when attacker targets victim (IDOR)', async () => {
      await expect(
        controller.requestWithdrawal('victim-456', { amount: 1000 }, req('attacker-999')),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws BadRequestException for zero amount', async () => {
      await expect(
        controller.requestWithdrawal('user-123', { amount: 0 }, req('user-123')),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('POST subscribe', () => {
    it.each([
      ['vip', 100000, 365],
      ['vvip', 300000, 365],
      ['health_insurance', 50000, 30],
    ])('charges the PRD price for %s and records the plan', async (tier, cost, days) => {
      walletModel.findOneAndUpdate.mockResolvedValueOnce({ balance: 1 });

      const result = await controller.subscribe({ tier }, req('user-123'));

      expect(walletModel.findOneAndUpdate).toHaveBeenCalledWith(
        { userId: 'user-123', balance: { $gte: cost } },
        expect.objectContaining({
          $inc: { balance: -cost },
          $push: { transactions: expect.objectContaining({ amount: cost, type: 'subscription' }) },
        }),
        { new: true },
      );
      const update = userModel.updateOne.mock.calls[0][1];
      expect(update.subscriptionTier).toBe(tier);
      const daysAhead = Math.round((update.subscriptionExpiresAt.getTime() - Date.now()) / 86400000);
      expect(daysAhead).toBe(days);
      expect(result).toMatchObject({ success: true, tier });
    });

    it('charges the logged-in user even if the body names someone else', async () => {
      walletModel.findOneAndUpdate.mockResolvedValueOnce({ balance: 1 });
      await controller.subscribe({ tier: 'vip', userId: 'victim-456' } as any, req('user-123'));
      expect(walletModel.findOneAndUpdate.mock.calls[0][0]).toEqual({ userId: 'user-123', balance: { $gte: 100000 } });
    });

    it('rejects an unknown plan', async () => {
      await expect(controller.subscribe({ tier: 'free' }, req('user-123'))).rejects.toThrow(BadRequestException);
      expect(walletModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('rejects when the balance does not cover the plan, without recording it', async () => {
      walletModel.findOneAndUpdate.mockResolvedValueOnce(null);
      walletSvc.getWalletByUserId.mockResolvedValueOnce({ balance: 10 });
      await expect(controller.subscribe({ tier: 'vvip' }, req('user-123'))).rejects.toThrow(BadRequestException);
      expect(userModel.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('POST :userId/reserve', () => {
    const consultation = (fields: object) =>
      consultationModel.findById.mockReturnValue({ lean: () => Promise.resolve(fields) });
    beforeEach(() => {
      (walletSvc as any).reserve = jest.fn().mockResolvedValue(undefined);
    });

    it("holds the consultation's server-set price, ignoring the amount the app sends", async () => {
      consultation({ userId: 'user-123', amount: 3000, status: 'pending' });
      await controller.reserveForConsultation('user-123', { amount: 1, consultationId: 'c-1' }, req('user-123'));
      expect((walletSvc as any).reserve).toHaveBeenCalledWith('user-123', 3000, 'c-1');
    });

    it("refuses to hold money for someone else's consultation", async () => {
      consultation({ userId: 'other', amount: 3000, status: 'pending' });
      await expect(
        controller.reserveForConsultation('user-123', { amount: 3000, consultationId: 'c-1' }, req('user-123')),
      ).rejects.toThrow();
      expect((walletSvc as any).reserve).not.toHaveBeenCalled();
    });

    it('refuses a completed consultation', async () => {
      consultation({ userId: 'user-123', amount: 3000, status: 'completed' });
      await expect(
        controller.reserveForConsultation('user-123', { amount: 3000, consultationId: 'c-1' }, req('user-123')),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('payouts (Credit Me → paid → OK)', () => {
    it('records the payout, snapshots bank details and hides the provider from patients', async () => {
      userModel.findById.mockReturnValueOnce({
        _id: 'user-123',
        role: 'medical_practitioner',
        bankDetails: [{ bankName: 'GTBank', accountName: 'Chi', accountNumber: '0123456789' }],
      });
      walletModel.findOneAndUpdate.mockResolvedValueOnce({ balance: 0 });

      const result: any = await controller.requestWithdrawal('user-123', { amount: 1500 }, req('user-123'));

      expect(payoutModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-123',
          amount: 1500,
          status: 'pending',
          bankDetails: { bankName: 'GTBank', accountName: 'Chi', accountNumber: '0123456789' },
        }),
      );
      expect(userModel.updateOne).toHaveBeenCalledWith({ _id: 'user-123' }, { payoutPending: true });
      expect(result.payoutId).toBe('payout-1');
    });

    it('freezes Credit Me while a payout is pending or paid-but-unconfirmed', async () => {
      payoutModel.exists.mockResolvedValueOnce({ _id: 'open' });
      await expect(
        controller.requestWithdrawal('user-123', { amount: 100 }, req('user-123')),
      ).rejects.toThrow(BadRequestException);
      expect(walletModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('OK confirms a paid payout and makes the provider available again', async () => {
      payoutModel.findOneAndUpdate.mockResolvedValueOnce({ _id: 'p-1', status: 'confirmed' });

      await controller.confirmPayout('user-123', 'p-1', req('user-123'));

      expect(payoutModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'p-1', userId: 'user-123', status: 'paid' },
        expect.objectContaining({ status: 'confirmed', confirmedAt: expect.any(Date) }),
        { new: true },
      );
      expect(userModel.updateOne).toHaveBeenCalledWith({ _id: 'user-123' }, { payoutPending: false });
    });

    it('OK is refused before admin has paid', async () => {
      payoutModel.findOneAndUpdate.mockResolvedValueOnce(null);
      await expect(controller.confirmPayout('user-123', 'p-1', req('user-123'))).rejects.toThrow(BadRequestException);
      expect(userModel.updateOne).not.toHaveBeenCalled();
    });

    it("cannot confirm or list someone else's payouts", async () => {
      await expect(controller.confirmPayout('victim', 'p-1', req('attacker'))).rejects.toThrow(ForbiddenException);
      await expect(controller.getPayouts('victim', req('attacker'))).rejects.toThrow(ForbiddenException);
    });
  });
});
