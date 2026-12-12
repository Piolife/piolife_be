import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { PharmacyStockService } from './pharmacy-stock.service';
import { PharmacyStock } from './schema/pharmacy-stock.schema';
import { PharmacySale } from './schema/pharmacyOrder.schema';
import { Wallet } from '../wallet/schema/wallet.schema';
import { User } from '../user/Schema/user.schema';
import { WalletService } from '../wallet/wallet.service';
import { PharmacyRxShare } from './schema/pharmacy-rx-share.schema';
import { Prescription } from '../sessions/schema/prescription.schema';
import { NotificationService } from '../services/notifications/notification.service';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saved = (fields: object) => ({ ...fields, save: jest.fn().mockResolvedValue(fields) } as any);

describe('PharmacyStockService', () => {
  let service: PharmacyStockService;

  const walletSvc = {};
  const stockModel: any = { find: jest.fn(), findOne: jest.fn(), findById: jest.fn(), create: jest.fn() };
  const walletModel: any = { findOne: jest.fn() };
  const userModel: any = { findById: jest.fn() };
  const saleModel: any = { create: jest.fn() };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PharmacyStockService,
        { provide: WalletService, useValue: walletSvc },
        { provide: getModelToken(PharmacyStock.name), useValue: stockModel },
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(PharmacySale.name), useValue: saleModel },
        { provide: getModelToken(PharmacyRxShare.name), useValue: {} },
        { provide: getModelToken(Prescription.name), useValue: {} },
        { provide: NotificationService, useValue: { sendToDevice: jest.fn() } },
      ],
    }).compile();
    service = module.get<PharmacyStockService>(PharmacyStockService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── createOrder ───────────────────────────────────────────────────────────

  describe('createOrder', () => {
    it('throws NotFoundException when no drugs match the pharmacy', async () => {
      stockModel.find.mockResolvedValue([]);

      await expect(
        service.createOrder(['drug-1'], 'patient-1', 'pharmacy-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when patient wallet balance is insufficient', async () => {
      stockModel.find.mockResolvedValue([{ _id: 'drug-1', price: 5000, name: 'Amoxicillin' }]);
      walletModel.findOne.mockResolvedValue(saved({ balance: 500, transactions: [] }));

      await expect(
        service.createOrder(['drug-1'], 'patient-1', 'pharmacy-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when patient has no wallet', async () => {
      stockModel.find.mockResolvedValue([{ _id: 'drug-1', price: 1000, name: 'Paracetamol' }]);
      walletModel.findOne.mockResolvedValue(null);

      await expect(
        service.createOrder(['drug-1'], 'patient-1', 'pharmacy-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('deducts patient wallet and credits pharmacy on successful order', async () => {
      const drug = { _id: { toString: () => 'drug-1' }, price: 2000, name: 'Amoxicillin' };
      stockModel.find.mockResolvedValue([drug]);

      const patientWallet = saved({ balance: 10000, transactions: [], userId: 'patient-1' });
      const pharmacyWallet = saved({ balance: 500, transactions: [], userId: 'pharmacy-1' });
      walletModel.findOne
        .mockResolvedValueOnce(patientWallet)   // patient wallet lookup
        .mockResolvedValueOnce(pharmacyWallet);  // pharmacy wallet lookup

      saleModel.create.mockResolvedValue({ _id: 'sale-1' });

      await service.createOrder(['drug-1'], 'patient-1', 'pharmacy-1');

      expect(patientWallet.balance).toBe(8000);  // 10000 - 2000
      expect(pharmacyWallet.balance).toBe(2500); // 500 + 2000
      expect(patientWallet.transactions).toHaveLength(1);
      expect(pharmacyWallet.transactions).toHaveLength(1);
    });

    it('applies quantity multiplier to total cost', async () => {
      const drug = { _id: { toString: () => 'd-1' }, price: 500, name: 'Ibuprofen' };
      stockModel.find.mockResolvedValue([drug]);

      const patientWallet = saved({ balance: 5000, transactions: [], userId: 'patient-1' });
      walletModel.findOne
        .mockResolvedValueOnce(patientWallet)
        .mockResolvedValueOnce(saved({ balance: 0, transactions: [] }));
      saleModel.create.mockResolvedValue({ _id: 'sale-2' });

      await service.createOrder(['d-1'], 'patient-1', 'pharmacy-1', { 'd-1': 3 });

      expect(patientWallet.balance).toBe(3500); // 5000 - (500 × 3)
    });

    // findById(...).select(...).lean() chain for the pharmacy's delivery fee
    const pharmacyWithFee = (homeServiceFee: number) =>
      userModel.findById.mockReturnValue({
        select: () => ({ lean: () => Promise.resolve({ homeServiceFee }) }),
      });

    it("adds the pharmacy's delivery fee when delivery is requested", async () => {
      stockModel.find.mockResolvedValue([{ _id: 'd-1', price: 2000, name: 'Amoxicillin' }]);
      pharmacyWithFee(3000);
      const patientWallet = saved({ balance: 10000, transactions: [] });
      const pharmacyWallet = saved({ balance: 0, transactions: [] });
      walletModel.findOne
        .mockResolvedValueOnce(patientWallet)
        .mockResolvedValueOnce(pharmacyWallet);
      saleModel.create.mockResolvedValue({ _id: 'sale-3' });

      const result = await service.createOrder(['d-1'], 'patient-1', 'pharmacy-1', undefined, true);

      expect(patientWallet.balance).toBe(5000); // 10000 − (2000 + 3000 delivery)
      expect(pharmacyWallet.balance).toBe(5000);
      expect(result.totalAmount).toBe(5000);
      expect(saleModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ withDelivery: true, deliveryFee: 3000, totalAmount: 5000 }),
      );
    });

    it('charges no delivery fee when delivery is not requested', async () => {
      stockModel.find.mockResolvedValue([{ _id: 'd-1', price: 2000, name: 'Amoxicillin' }]);
      const patientWallet = saved({ balance: 10000, transactions: [] });
      walletModel.findOne
        .mockResolvedValueOnce(patientWallet)
        .mockResolvedValueOnce(saved({ balance: 0, transactions: [] }));
      saleModel.create.mockResolvedValue({ _id: 'sale-4' });

      await service.createOrder(['d-1'], 'patient-1', 'pharmacy-1', undefined, false);

      expect(patientWallet.balance).toBe(8000);
      expect(userModel.findById).not.toHaveBeenCalled();
    });
  });
});
