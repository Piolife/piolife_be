import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { LoanController } from './loan.controller';
import { LoanService } from './loan.service';
import { WalletService } from '../wallet/wallet.service';
import { User } from '../user/Schema/user.schema';

describe('LoanController', () => {
  let controller: LoanController;

  const loanSvc = {
    requestLoan: jest.fn(),
    repayLoan: jest.fn(),
    getUserLoansWithBalance: jest.fn(),
    getLoanHistory: jest.fn(),
  };

  const walletSvc = {
    getWallet: jest.fn(),
  };

  const userModel: any = {
    findById: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [LoanController],
      providers: [
        { provide: LoanService, useValue: loanSvc },
        { provide: WalletService, useValue: walletSvc },
        { provide: getModelToken(User.name), useValue: userModel },
      ],
    }).compile();
    controller = module.get<LoanController>(LoanController);
  });

  afterEach(() => jest.clearAllMocks());

  // ── requestLoan ───────────────────────────────────────────────────────────

  it('requestLoan throws NotFoundException when user does not exist', async () => {
    userModel.findById.mockResolvedValue(null);
    await expect(
      controller.requestLoan('ghost', { amount: 1000 } as any),
    ).rejects.toThrow(NotFoundException);
    expect(loanSvc.requestLoan).not.toHaveBeenCalled();
  });

  it('requestLoan throws BadRequestException when amount is zero', async () => {
    userModel.findById.mockResolvedValue({ _id: 'user-1' });
    await expect(
      controller.requestLoan('user-1', { amount: 0 } as any),
    ).rejects.toThrow(BadRequestException);
  });

  it('requestLoan delegates to service when valid', async () => {
    userModel.findById.mockResolvedValue({ _id: 'user-1' });
    loanSvc.requestLoan.mockResolvedValue({ message: 'Loan approved', loanBalance: 5000 });
    const result = await controller.requestLoan('user-1', { amount: 5000 } as any);
    expect(loanSvc.requestLoan).toHaveBeenCalledWith('user-1', 5000);
    expect(result).toMatchObject({ loanBalance: 5000 });
  });

  // ── getLoanEligibility ────────────────────────────────────────────────────

  it('getLoanEligibility throws NotFoundException when user does not exist', async () => {
    userModel.findById.mockResolvedValue(null);
    await expect(controller.getLoanEligibility('ghost')).rejects.toThrow(NotFoundException);
  });

  it('getLoanEligibility throws NotFoundException when wallet does not exist', async () => {
    userModel.findById.mockResolvedValue({ _id: 'user-1' });
    walletSvc.getWallet.mockResolvedValue(null);
    await expect(controller.getLoanEligibility('user-1')).rejects.toThrow(NotFoundException);
  });

  it('getLoanEligibility returns eligibility data', async () => {
    userModel.findById.mockResolvedValue({ _id: 'user-1' });
    walletSvc.getWallet.mockResolvedValue({ balance: 5000, loanEligibility: 10000 });
    const result = await controller.getLoanEligibility('user-1');
    expect(result).toMatchObject({ userId: 'user-1', loanEligibility: 10000, walletBalance: 5000 });
  });

  // ── repayLoan ─────────────────────────────────────────────────────────────

  it('repayLoan throws BadRequestException when amount is zero', async () => {
    await expect(
      controller.repayLoan('user-1', 'loan-1', { amount: 0 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('repayLoan delegates to service when valid', async () => {
    loanSvc.repayLoan.mockResolvedValue({ message: 'Repayment successful' });
    const result = await controller.repayLoan('user-1', 'loan-1', { amount: 2000 });
    expect(loanSvc.repayLoan).toHaveBeenCalledWith('user-1', 'loan-1', 2000);
    expect(result.message).toContain('successful');
  });

  // ── getLoanHistory ────────────────────────────────────────────────────────

  it('getLoanHistory throws NotFoundException when user does not exist', async () => {
    userModel.findById.mockResolvedValue(null);
    await expect(controller.getLoanHistory('ghost')).rejects.toThrow(NotFoundException);
  });

  it('getLoanHistory delegates to service when user exists', async () => {
    userModel.findById.mockResolvedValue({ _id: 'user-1' });
    loanSvc.getLoanHistory.mockResolvedValue([{ _id: 'loan-1', amount: 5000 }]);
    const result = await controller.getLoanHistory('user-1');
    expect(loanSvc.getLoanHistory).toHaveBeenCalledWith('user-1');
    expect(result).toHaveLength(1);
  });
});
