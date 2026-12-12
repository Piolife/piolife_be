import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import axios from 'axios';
import { EmergencyStockService } from './emergency.service';
import { EmergencyStock } from './schema/emergency.schema';
import { Wallet } from '../wallet/schema/wallet.schema';
import { User } from '../user/Schema/user.schema';
import { WalletService } from '../wallet/wallet.service';
import { StreamService } from '../stream/stream.service';
import { NotificationService } from '../services/notifications/notification.service';

jest.mock('axios');
const mockedGet = (axios as jest.Mocked<typeof axios>).get;

// Mock that supports both constructor usage (new Model(data).save()) and static methods
const makeMockModel = (): any => {
  const ctor: any = jest.fn().mockImplementation(function (this: any, data: any) {
    Object.assign(this, data);
    this.save = jest.fn().mockResolvedValue(data);
  });
  ctor.find = jest.fn();
  return ctor;
};

// Helper: provider object whose .toObject() returns its own fields
const makeProvider = (id: string, lat: number, lng: number) => ({
  _id: id,
  latitude: lat,
  longitude: lng,
  officerInCharge: 'Officer Test',
  toObject: jest.fn().mockReturnValue({ _id: id, latitude: lat, longitude: lng, officerInCharge: 'Officer Test' }),
});

const GEO_OK = (lat: number, lng: number) => ({
  data: { status: 'OK', results: [{ geometry: { location: { lat, lng } } }] },
});

const formData: any = {
  address: '123 Test St',
  ward: 'Test Ward',
  lga: 'Test LGA',
  state: 'Test State',
  natureOfIncident: 'Road Accident',
};

describe('EmergencyStockService', () => {
  let service: EmergencyStockService;

  const walletSvc = {
    getWalletByUserId: jest.fn(),
    debit: jest.fn().mockResolvedValue(undefined),
    credit: jest.fn().mockResolvedValue(undefined),
  };

  const streamSvc = {
    sendEmergencyAlert: jest.fn().mockResolvedValue(undefined),
  };
  const notificationSvc = { sendToDevice: jest.fn().mockResolvedValue(undefined) };

  // stockModel and emergencyStockModel share the same token — one mock serves both
  const emergencyModel: any = makeMockModel();
  const walletModel: any = { findOne: jest.fn() };
  const userModel: any = { find: jest.fn() };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmergencyStockService,
        { provide: WalletService, useValue: walletSvc },
        { provide: StreamService, useValue: streamSvc },
        { provide: NotificationService, useValue: notificationSvc },
        { provide: getModelToken(EmergencyStock.name), useValue: emergencyModel },
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(User.name), useValue: userModel },
      ],
    }).compile();
    service = module.get<EmergencyStockService>(EmergencyStockService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── geocodeAddress ────────────────────────────────────────────────────────

  describe('geocodeAddress', () => {
    it('throws BadRequestException when Google Maps returns non-OK status', async () => {
      mockedGet.mockResolvedValue({ data: { status: 'ZERO_RESULTS', results: [] } });
      await expect(service.geocodeAddress(formData)).rejects.toThrow(BadRequestException);
    });

    it('returns latitude and longitude on success', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.5244, 3.3792));
      const result = await service.geocodeAddress(formData);
      expect(result).toEqual({ latitude: 6.5244, longitude: 3.3792 });
    });
  });

  // ── handleEmergencyRequest ────────────────────────────────────────────────

  describe('handleEmergencyRequest', () => {
    const COST = 150000;
    const providersFound = (list: any[]) =>
      userModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(list) }),
      });

    beforeEach(() => {
      emergencyModel.create = jest.fn().mockImplementation(async (data: any) => ({ _id: 'emg-new', ...data }));
      emergencyModel.deleteOne = jest.fn().mockResolvedValue(undefined);
    });

    it('throws ForbiddenException when wallet balance is insufficient, moving no money', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.5, 3.3));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: 100, loanBalance: 0 });

      await expect(service.handleEmergencyRequest('user-1', formData)).rejects.toThrow(ForbiddenException);
      expect(walletSvc.debit).not.toHaveBeenCalled();
      expect(emergencyModel.create).not.toHaveBeenCalled();
    });

    it('charges nothing when no provider is available', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.5, 3.3));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      providersFound([]);

      await expect(service.handleEmergencyRequest('user-1', formData)).rejects.toThrow(BadRequestException);
      expect(walletSvc.debit).not.toHaveBeenCalled();
      expect(walletSvc.credit).not.toHaveBeenCalled();
    });

    it('saves the request, then charges the caller and pays the nearest provider', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.5, 3.3));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      providersFound([makeProvider('far', 9.0, 7.5), makeProvider('provider-1', 6.5001, 3.3001)]);

      const result = await service.handleEmergencyRequest('user-1', formData);

      expect(emergencyModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ caller: 'user-1', facility: 'provider-1', latitude: 6.5, longitude: 3.3, services_amount: COST }),
      );
      const savedFirst = emergencyModel.create.mock.invocationCallOrder[0];
      expect(savedFirst).toBeLessThan(walletSvc.debit.mock.invocationCallOrder[0]);
      expect(walletSvc.debit).toHaveBeenCalledWith('user-1', COST, 'Emergency service request', 'emergency_payment');
      expect(walletSvc.credit).toHaveBeenCalledWith('provider-1', COST, 'Emergency service response', 'emergency_revenue');
      expect(streamSvc.sendEmergencyAlert).toHaveBeenCalled();
      expect(result.provider.id).toBe('provider-1');
    });

    it('accepts a caller at the scene who sends GPS only (no address fields)', async () => {
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      providersFound([makeProvider('provider-1', 6.5001, 3.3001)]);

      await service.handleEmergencyRequest('user-1', { latitude: 6.5, longitude: 3.3, incidentType: '' } as any);

      expect(mockedGet).not.toHaveBeenCalled(); // no geocoding needed
      expect(emergencyModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ state: '', ward: '', lga: '', address: '', latitude: 6.5, longitude: 3.3 }),
      );
    });

    it('geocodes the description and landmark when the caller is not at the scene', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.6, 3.35));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      providersFound([makeProvider('provider-1', 6.6001, 3.3501)]);

      await service.handleEmergencyRequest('user-1', {
        locationDescription: 'Opposite Shoprite, Allen Avenue',
        landmark: 'Bus Stop',
        incidentType: 'Auto Crash',
      } as any);

      const url = decodeURIComponent(mockedGet.mock.calls[0][0] as string);
      const address = url.slice(url.indexOf('address=') + 8, url.indexOf('&key='));
      expect(address).toBe('Opposite Shoprite, Allen Avenue, Bus Stop, Nigeria');
    });

    it('asks for a location when there is neither GPS nor any description', async () => {
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      await expect(service.handleEmergencyRequest('user-1', { incidentType: 'Fire' } as any)).rejects.toThrow(
        BadRequestException,
      );
      expect(walletSvc.debit).not.toHaveBeenCalled();
    });

    it('removes the saved request if charging the caller fails', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.5, 3.3));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      providersFound([makeProvider('provider-1', 6.5001, 3.3001)]);
      walletSvc.debit.mockRejectedValueOnce(new ForbiddenException('Insufficient balance and loan limit.'));

      await expect(service.handleEmergencyRequest('user-1', formData)).rejects.toThrow(ForbiddenException);
      expect(emergencyModel.deleteOne).toHaveBeenCalledWith({ _id: 'emg-new' });
      expect(walletSvc.credit).not.toHaveBeenCalled();
    });

    it('sends the provider a push notification when they have a device registered', async () => {
      mockedGet.mockResolvedValue(GEO_OK(6.5, 3.3));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: COST, loanBalance: 0 });
      const provider = makeProvider('provider-1', 6.5001, 3.3001);
      provider.toObject.mockReturnValue({ _id: 'provider-1', latitude: 6.5001, longitude: 3.3001, fcmToken: 'dev-1' });
      providersFound([provider]);

      await service.handleEmergencyRequest('user-1', { ...formData, landmark: 'Market' });

      expect(notificationSvc.sendToDevice).toHaveBeenCalledWith(
        'dev-1',
        '🚨 New emergency',
        expect.stringContaining('Market'),
        { type: 'emergency_request', emergencyId: 'emg-new' },
      );
    });
  });

  // ── getEmergenciesByFacility ──────────────────────────────────────────────

  describe('getEmergenciesByFacility', () => {
    it('returns the newest requests first, with the caller attached', async () => {
      const emergencies = [{ _id: 'emg-1', facility: 'fac-1', caller: 'user-1' }];
      emergencyModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(emergencies) }),
      });
      userModel.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([{ _id: 'user-1', firstName: 'Ada', phoneNumber: '080' }]),
        }),
      });

      const result = await service.getEmergenciesByFacility('fac-1');
      expect(emergencyModel.find).toHaveBeenCalledWith({ facility: 'fac-1' });
      expect(result[0].callerUser).toEqual({ _id: 'user-1', firstName: 'Ada', phoneNumber: '080' });
    });
  });

  // ── getEmergenciesByClient ────────────────────────────────────────────────

  describe('getEmergenciesByClient', () => {
    it('returns emergencies sorted by createdAt desc', async () => {
      const emergencies = [{ _id: 'emg-2', caller: 'user-1' }];
      emergencyModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(emergencies) }),
      });

      const result = await service.getEmergenciesByClient('user-1');
      expect(emergencyModel.find).toHaveBeenCalledWith({ caller: 'user-1' });
      expect(result).toHaveLength(1);
    });
  });
});
