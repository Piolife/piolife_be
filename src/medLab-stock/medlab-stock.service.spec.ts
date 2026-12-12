import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { MedLabStockService } from './medlab-stock.service';
import { MedLabStock } from './schema/medlab-stock.schema';
import { MedLabOrder } from './schema/laborder.schema';
import { Wallet } from '../wallet/schema/wallet.schema';
import { WalletService } from '../wallet/wallet.service';
import { User } from '../user/Schema/user.schema';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saved = (fields: object) => ({ ...fields, save: jest.fn().mockResolvedValue(fields) } as any);

describe('MedLabStockService', () => {
  let service: MedLabStockService;

  const walletSvc = { getWalletByUserId: jest.fn() };

  const stockModel: any = {
    findOne: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
  };
  const walletModel: any = { findOne: jest.fn() };
  const labOrderModel: any = { create: jest.fn() };
  const userModel: any = { findById: jest.fn() };
  // findById(...).select(...).lean() chain for the lab's home service fee
  const labWithFee = (homeServiceFee: number) =>
    userModel.findById.mockReturnValue({
      select: () => ({ lean: () => Promise.resolve({ homeServiceFee }) }),
    });

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedLabStockService,
        { provide: WalletService, useValue: walletSvc },
        { provide: getModelToken(MedLabStock.name), useValue: stockModel },
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(MedLabOrder.name), useValue: labOrderModel },
        { provide: getModelToken(User.name), useValue: userModel },
      ],
    }).compile();
    service = module.get<MedLabStockService>(MedLabStockService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── create (stock item) ───────────────────────────────────────────────────

  describe('create', () => {
    it('throws BadRequestException when test already exists for this lab', async () => {
      stockModel.findOne.mockResolvedValue({ _id: 'existing', name: 'malaria test' });

      await expect(
        service.create({ name: 'Malaria Test', price: 2000 } as any, 'lab-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates and returns the new lab stock item', async () => {
      stockModel.findOne.mockResolvedValue(null);
      const newItem = { _id: 'stock-1', name: 'typhoid test', price: 3000, user: 'lab-1' };
      stockModel.create.mockResolvedValue(newItem);

      const result = await service.create({ name: 'Typhoid Test', price: 3000 } as any, 'lab-1');
      expect(result).toMatchObject({ name: 'typhoid test' });
    });
  });

  // ── createLabOrder ────────────────────────────────────────────────────────

  describe('createLabOrder', () => {
    it('throws NotFoundException when no matching tests found', async () => {
      stockModel.find.mockResolvedValue([]);

      await expect(
        service.createLabOrder({
          testIds: ['t-1'],
          userId: 'patient-1',
          labId: 'lab-1',
          diagnosisNote: '',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when patient balance is insufficient', async () => {
      stockModel.find.mockResolvedValue([{ _id: 't-1', price: 5000 }]);
      walletSvc.getWalletByUserId.mockResolvedValue(saved({ balance: 100, transactions: [] }));

      await expect(
        service.createLabOrder({
          testIds: ['t-1'],
          userId: 'patient-1',
          labId: 'lab-1',
          diagnosisNote: '',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deducts patient wallet and creates order on success', async () => {
      const tests = [{ _id: 't-1', price: 1000, name: 'FBC' }];
      stockModel.find.mockResolvedValue(tests);
      const patientWallet = saved({ balance: 5000, transactions: [] });
      const labWallet = saved({ balance: 0, transactions: [] });
      // service calls getWalletByUserId twice: first for patient, then for lab
      walletSvc.getWalletByUserId
        .mockResolvedValueOnce(patientWallet)
        .mockResolvedValueOnce(labWallet);
      labOrderModel.create.mockResolvedValue({ _id: 'order-1' });

      await service.createLabOrder({
        testIds: ['t-1'],
        userId: 'patient-1',
        labId: 'lab-1',
        diagnosisNote: 'routine check',
      });

      expect(patientWallet.balance).toBe(4000);
      expect(patientWallet.transactions).toHaveLength(1);
      expect(labWallet.balance).toBe(1000); // lab was credited
      expect(labOrderModel.create).toHaveBeenCalled();
      expect(userModel.findById).not.toHaveBeenCalled(); // no home service, no fee lookup
    });

    it("adds the lab's home service fee when home service is requested", async () => {
      stockModel.find.mockResolvedValue([{ _id: 't-1', price: 1000, name: 'FBC' }]);
      labWithFee(3000);
      const patientWallet = saved({ balance: 5000, transactions: [] });
      const labWallet = saved({ balance: 0, transactions: [] });
      walletSvc.getWalletByUserId
        .mockResolvedValueOnce(patientWallet)
        .mockResolvedValueOnce(labWallet);
      labOrderModel.create.mockResolvedValue({ _id: 'order-2' });

      const result = await service.createLabOrder({
        testIds: ['t-1'],
        userId: 'patient-1',
        labId: 'lab-1',
        withHomeService: true,
      });

      expect(patientWallet.balance).toBe(1000); // 5000 − (1000 test + 3000 home service)
      expect(labWallet.balance).toBe(4000);
      expect(result.totalAmount).toBe(4000);
      expect(labOrderModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ withHomeService: true, homeServiceFee: 3000, totalAmount: 4000 }),
      );
    });

    it('rejects a home service order the patient cannot afford including the fee', async () => {
      stockModel.find.mockResolvedValue([{ _id: 't-1', price: 1000 }]);
      labWithFee(3000);
      walletSvc.getWalletByUserId.mockResolvedValue(saved({ balance: 2000, transactions: [] }));

      await expect(
        service.createLabOrder({ testIds: ['t-1'], userId: 'patient-1', labId: 'lab-1', withHomeService: true }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
