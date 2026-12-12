import { Test, TestingModule } from '@nestjs/testing';
import { EmergencyStockController } from './emergency.controller';
import { EmergencyStockService } from './emergency.service';
import { ForbiddenException } from '@nestjs/common';

const req = (userId: string) => ({ user: { userId } } as any);

describe('EmergencyStockController', () => {
  let controller: EmergencyStockController;

  const svc = {
    geocodeAddress: jest.fn(),
    handleEmergencyRequest: jest.fn(),
    getEmergenciesByFacility: jest.fn(),
    getEmergenciesByClient: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [EmergencyStockController],
      providers: [{ provide: EmergencyStockService, useValue: svc }],
    }).compile();
    controller = module.get<EmergencyStockController>(EmergencyStockController);
  });

  afterEach(() => jest.clearAllMocks());

  it('geocode delegates formData to service', async () => {
    svc.geocodeAddress.mockResolvedValue({ latitude: 6.5, longitude: 3.3 });
    const result = await controller.geocode({ address: '123 Main St', ward: 'W', lga: 'L', state: 'S' } as any);
    expect(svc.geocodeAddress).toHaveBeenCalled();
    expect(result).toEqual({ latitude: 6.5, longitude: 3.3 });
  });

  it('handleEmergency passes userId from request and formData', async () => {
    svc.handleEmergencyRequest.mockResolvedValue({ message: 'Emergency request handled successfully' });
    const formData = { address: '1 Test St', ward: 'W', lga: 'L', state: 'S', natureOfIncident: 'Accident' } as any;
    const result = await controller.handleEmergency(req('user-1'), formData);
    expect(svc.handleEmergencyRequest).toHaveBeenCalledWith('user-1', formData);
    expect(result.message).toContain('Emergency');
  });

  it('getEmergenciesByFacility returns the facility its own requests', async () => {
    svc.getEmergenciesByFacility.mockResolvedValue([{ _id: 'emg-1', facility: 'fac-1' }]);
    const result = await controller.getEmergenciesByFacility('fac-1', req('fac-1'));
    expect(svc.getEmergenciesByFacility).toHaveBeenCalledWith('fac-1');
    expect(result).toHaveLength(1);
  });

  it("refuses another facility's requests (they include callers' phone numbers)", async () => {
    await expect(controller.getEmergenciesByFacility('fac-1', req('someone-else'))).rejects.toThrow(ForbiddenException);
    expect(svc.getEmergenciesByFacility).not.toHaveBeenCalled();
  });

  it('lets an admin read any facility', async () => {
    svc.getEmergenciesByFacility.mockResolvedValue([]);
    await controller.getEmergenciesByFacility('fac-1', { user: { userId: 'admin-1', role: 'admin' } } as any);
    expect(svc.getEmergenciesByFacility).toHaveBeenCalledWith('fac-1');
  });

  it('getEmergenciesByClient returns the client their own requests', async () => {
    svc.getEmergenciesByClient.mockResolvedValue([{ _id: 'emg-2', caller: 'user-1' }]);
    const result = await controller.getEmergenciesByClient('user-1', req('user-1'));
    expect(svc.getEmergenciesByClient).toHaveBeenCalledWith('user-1');
    expect(result).toHaveLength(1);
  });

  it("refuses another client's requests", async () => {
    await expect(controller.getEmergenciesByClient('user-1', req('user-2'))).rejects.toThrow(ForbiddenException);
  });
});
