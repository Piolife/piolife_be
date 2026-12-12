import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { WalletService } from './wallet.service';
import { Wallet } from './schema/wallet.schema';
import { User } from '../user/Schema/user.schema';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saved = (fields: object) => ({ ...fields, save: jest.fn().mockResolvedValue(fields) } as any);
// Works with BOTH `await model.findOne()` and `await model.findOne().exec()`
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const query = (val: any) => ({
  exec: jest.fn().mockResolvedValue(val),
  then: (res: any, rej: any) => Promise.resolve(val).then(res, rej),
  catch: (rej: any) => Promise.resolve(val).catch(rej),
});

describe('WalletService', () => {
  let service: WalletService;

  const walletModel: any = {
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    create: jest.fn(),
    exists: jest.fn(),
  };
  const userModel: any = {};

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WalletService,
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(User.name), useValue: userModel },
      ],
    }).compile();
    service = module.get<WalletService>(WalletService);
  });

  afterEach(() => jest.clearAllMocks());
  beforeEach(() => walletModel.exists.mockResolvedValue(null));

  // ── getWalletBalance ──────────────────────────────────────────────────────

  describe('getWalletBalance', () => {
    it('returns the spendable balance (minus held consultation fees), loan and held amounts', async () => {
      walletModel.findOne.mockResolvedValue({ balance: 5000, loanBalance: 1000, reserved: 1500 });
      const result = await service.getWalletBalance('user-1');
      expect(result).toEqual({ balance: 3500, loanBalance: 1000, reserved: 1500 });
    });

    it('throws NotFoundException when wallet does not exist', async () => {
      walletModel.findOne.mockResolvedValue(null);
      await expect(service.getWalletBalance('ghost')).rejects.toThrow(NotFoundException);
    });
  });

  // ── getWalletByUserId ─────────────────────────────────────────────────────

  describe('getWalletByUserId', () => {
    it('returns wallet document when found', async () => {
      const wallet = saved({ balance: 2000, loanBalance: 0 });
      walletModel.findOne.mockReturnValue(query(wallet));
      const result = await service.getWalletByUserId('user-1');
      expect(result).toMatchObject({ balance: 2000 });
    });

    it('throws NotFoundException when wallet is missing', async () => {
      walletModel.findOne.mockReturnValue(query(null));
      await expect(service.getWalletByUserId('ghost')).rejects.toThrow(NotFoundException);
    });
  });

  // ── debit ─────────────────────────────────────────────────────────────────

  describe('debit', () => {
    it('throws NotFoundException when wallet is missing', async () => {
      walletModel.findOne.mockResolvedValue(null);
      await expect(service.debit('ghost', 100, 'test')).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when combined balance and loan are insufficient', async () => {
      walletModel.findOne.mockResolvedValue(saved({ balance: 50, loanBalance: 30, transactions: [] }));
      await expect(service.debit('user-1', 200, 'payment')).rejects.toThrow(ForbiddenException);
    });

    it('deducts from balance first', async () => {
      const wallet = saved({ balance: 1000, loanBalance: 0, transactions: [] });
      walletModel.findOne.mockResolvedValue(wallet);
      await service.debit('user-1', 400, 'consultation');
      expect(wallet.balance).toBe(600);
    });

    it('deducts from loan when balance is depleted', async () => {
      const wallet = saved({ balance: 100, loanBalance: 500, transactions: [] });
      walletModel.findOne.mockResolvedValue(wallet);
      await service.debit('user-1', 400, 'emergency');
      expect(wallet.balance).toBe(0);
      expect(wallet.loanBalance).toBe(200); // 500 - (400-100)
    });
  });

  // ── credit ────────────────────────────────────────────────────────────────

  describe('credit', () => {
    it('throws NotFoundException when wallet is missing', async () => {
      walletModel.findOne.mockResolvedValue(null);
      await expect(service.credit('ghost', 100, 'bonus')).rejects.toThrow(NotFoundException);
    });

    it('adds amount to balance and records transaction', async () => {
      const wallet = saved({ balance: 200, transactions: [] });
      walletModel.findOne.mockResolvedValue(wallet);
      await service.credit('user-1', 500, 'referral bonus');
      expect(wallet.balance).toBe(700);
      expect(wallet.transactions).toHaveLength(1);
    });
  });

  // ── transferFunds ─────────────────────────────────────────────────────────

  describe('transferFunds', () => {
    it('throws ForbiddenException when user wallet balance is insufficient', async () => {
      walletModel.findOne
        .mockResolvedValueOnce(saved({ balance: 50, transactions: [] }))
        .mockResolvedValueOnce(saved({ balance: 0, transactions: [] }));

      await expect(
        service.transferFunds('patient-1', 'doc-1', 2000),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when practitioner has no wallet', async () => {
      walletModel.findOne
        .mockResolvedValueOnce(saved({ balance: 5000, transactions: [] }))
        .mockResolvedValueOnce(null);

      await expect(
        service.transferFunds('patient-1', 'doc-1', 1000),
      ).rejects.toThrow(NotFoundException);
    });

    it('moves funds from patient to practitioner', async () => {
      const patientWallet = saved({ balance: 5000, transactions: [] });
      const doctorWallet = saved({ balance: 1000, transactions: [] });
      walletModel.findOne
        .mockResolvedValueOnce(patientWallet)
        .mockResolvedValueOnce(doctorWallet);

      await service.transferFunds('patient-1', 'doc-1', 2000);

      expect(patientWallet.balance).toBe(3000);
      expect(doctorWallet.balance).toBe(3000);
      expect(patientWallet.transactions).toHaveLength(1);
      expect(doctorWallet.transactions).toHaveLength(1);
    });
  });

  // ── deposit (auto-loan-repayment logic) ───────────────────────────────────

  describe('deposit', () => {
    it('applies 30% of deposit to outstanding loan balance', async () => {
      // deposit() calls findOne directly (no .exec()), then findOneAndUpdate
      walletModel.findOne.mockReturnValue(query(saved({ balance: 0, loanBalance: 1000, transactions: [] })));
      walletModel.findOneAndUpdate.mockResolvedValue({ balance: 700, loanBalance: 700 });

      const result = await service.deposit('user-1', 1000, 'ref-abc', 'success');

      // 30% of 1000 = 300 applied to loan; remaining 700 added to balance
      expect(walletModel.findOneAndUpdate).toHaveBeenCalledWith(
        { userId: 'user-1', 'transactions.transactionRef': { $ne: expect.any(String) } },
        expect.objectContaining({
          $inc: expect.objectContaining({ balance: 700, loanBalance: -300 }),
        }),
        expect.any(Object),
      );
      expect(result.message).toMatch(/loan/i);
    });

    it('credits full amount when no outstanding loan', async () => {
      walletModel.findOne.mockReturnValue(query(saved({ balance: 0, loanBalance: 0, transactions: [] })));
      walletModel.findOneAndUpdate.mockResolvedValue({ balance: 1000, loanBalance: 0 });

      const result = await service.deposit('user-1', 1000, 'ref-xyz', 'success');

      expect(walletModel.findOneAndUpdate).toHaveBeenCalledWith(
        { userId: 'user-1', 'transactions.transactionRef': { $ne: expect.any(String) } },
        expect.objectContaining({
          $inc: expect.objectContaining({ balance: 1000 }),
        }),
        expect.any(Object),
      );
      expect(result.message).toBe('Deposit successful');
    });

    it('does not credit a Paystack reference that was already credited', async () => {
      walletModel.findOne.mockReturnValue(query(saved({ balance: 1000, loanBalance: 0, transactions: [] })));
      walletModel.exists.mockResolvedValue({ _id: 'wallet-1' });

      const result = await service.deposit('user-1', 1000, 'ref-dup', 'success');

      expect(walletModel.exists).toHaveBeenCalledWith({ 'transactions.transactionRef': 'ref-dup' });
      expect(walletModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(result.message).toBe('Deposit already credited');
    });

    it('credits nothing when a concurrent call already used the reference', async () => {
      walletModel.findOne.mockReturnValue(query(saved({ balance: 0, loanBalance: 0, transactions: [] })));
      walletModel.findOneAndUpdate.mockResolvedValue(null);

      const result = await service.deposit('user-1', 1000, 'ref-race', 'success');

      expect(result).toEqual({ success: true, message: 'Deposit already credited', deposit: null });
    });
  });
});
