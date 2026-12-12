import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { LoanService } from './loan.service';
import { Loan } from './schema/loan.schema';
import { LoanRepayment } from './schema/loanRepayment.schema';
import { WalletService } from '../wallet/wallet.service';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saved = (fields: object) => ({ ...fields, save: jest.fn().mockResolvedValue(fields) } as any);

describe('LoanService', () => {
  let service: LoanService;

  const walletSvc = {
    getWallet: jest.fn(),
    reduceLoanEligibility: jest.fn().mockResolvedValue(undefined),
    addFunds: jest.fn().mockResolvedValue(undefined),
    addTransaction: jest.fn().mockResolvedValue(undefined),
    updateLoanBalance: jest.fn().mockResolvedValue(undefined),
    reduceLoanBalance: jest.fn().mockResolvedValue(undefined),
  };

  const loanModel: any = {
    findOne: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
  };

  const repaymentModel: any = {
    aggregate: jest.fn(),
    create: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LoanService,
        { provide: WalletService, useValue: walletSvc },
        { provide: getModelToken(Loan.name), useValue: loanModel },
        { provide: getModelToken(LoanRepayment.name), useValue: repaymentModel },
      ],
    }).compile();
    service = module.get<LoanService>(LoanService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── requestLoan ───────────────────────────────────────────────────────────

  describe('requestLoan', () => {
    it('throws BadRequestException when there is an unpaid active loan', async () => {
      walletSvc.getWallet.mockResolvedValue(saved({ balance: 5000, loanEligibility: 50000 }));
      loanModel.findOne.mockResolvedValue(saved({ _id: 'loan-1', amount: 10000, status: 'approved' }));
      repaymentModel.aggregate.mockResolvedValue([{ total: 3000 }]); // 3000 < 10000 → unpaid

      await expect(service.requestLoan('user-1', 5000)).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when amount exceeds loan eligibility', async () => {
      walletSvc.getWallet.mockResolvedValue(saved({ balance: 5000, loanEligibility: 2000 }));
      loanModel.findOne.mockResolvedValue(null);

      await expect(service.requestLoan('user-1', 5000)).rejects.toThrow(BadRequestException);
    });

    it('approves loan, credits wallet, and returns loan document', async () => {
      walletSvc.getWallet.mockResolvedValue(saved({ balance: 0, loanEligibility: 20000 }));
      loanModel.findOne.mockResolvedValue(null);
      const newLoan = saved({ _id: 'loan-2', userId: 'user-1', amount: 5000, status: 'approved' });
      loanModel.create.mockResolvedValue(newLoan);

      const result = await service.requestLoan('user-1', 5000);

      expect(result).toMatchObject({ amount: 5000, status: 'approved' });
      expect(walletSvc.addFunds).toHaveBeenCalledWith('user-1', 5000);
    });

    it('clears fully-repaid active loan and proceeds to new loan', async () => {
      const oldLoan = saved({ _id: 'loan-old', amount: 5000, status: 'approved' });
      walletSvc.getWallet.mockResolvedValue(saved({ balance: 1000, loanEligibility: 10000 }));
      loanModel.findOne.mockResolvedValueOnce(oldLoan); // first call: check active loan
      repaymentModel.aggregate.mockResolvedValue([{ total: 5000 }]); // fully repaid
      const newLoan = saved({ _id: 'loan-new', amount: 3000, status: 'approved' });
      loanModel.create.mockResolvedValue(newLoan);

      const result = await service.requestLoan('user-1', 3000);

      expect(oldLoan.status).toBe('paid');
      expect(result).toMatchObject({ status: 'approved' });
    });
  });

  // ── repayLoan ─────────────────────────────────────────────────────────────

  describe('repayLoan', () => {
    it('throws NotFoundException when loan does not exist', async () => {
      loanModel.findById.mockResolvedValue(null);
      await expect(service.repayLoan('user-1', 'bad-loan', 1000)).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when loan belongs to a different user', async () => {
      loanModel.findById.mockResolvedValue({ _id: 'loan-1', userId: { toString: () => 'other-user' } });
      await expect(service.repayLoan('user-1', 'loan-1', 1000)).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when wallet balance is insufficient', async () => {
      loanModel.findById.mockResolvedValue({ _id: 'loan-1', userId: { toString: () => 'user-1' } });
      walletSvc.getWallet.mockResolvedValue(saved({ balance: 100 }));

      await expect(service.repayLoan('user-1', 'loan-1', 1000)).rejects.toThrow(BadRequestException);
    });
  });
});
