import { Test, TestingModule } from '@nestjs/testing';
import { PharmacyStockController } from './pharmacy-stock.controller';
import { PharmacyStockService } from './pharmacy-stock.service';

const req = (userId: string) => ({ user: { userId } } as any);

describe('PharmacyStockController', () => {
  let controller: PharmacyStockController;

  const svc = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    createOrder: jest.fn(),
    getOrdersByPharmacy: jest.fn(),
    buyItems: jest.fn(),
    updateStock: jest.fn(),
    delete: jest.fn(),
    getSales: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PharmacyStockController],
      providers: [{ provide: PharmacyStockService, useValue: svc }],
    }).compile();
    controller = module.get<PharmacyStockController>(PharmacyStockController);
  });

  afterEach(() => jest.clearAllMocks());

  it('create passes dto and userId from request', async () => {
    svc.create.mockResolvedValue({ _id: 'stock-1' });
    await controller.create({ name: 'Paracetamol' } as any, req('pharm-1'));
    expect(svc.create).toHaveBeenCalledWith({ name: 'Paracetamol' }, 'pharm-1');
  });

  it('findAll passes userId from request', async () => {
    svc.findAll.mockResolvedValue([{ _id: 'stock-1' }]);
    await controller.findAll(req('pharm-1'));
    expect(svc.findAll).toHaveBeenCalledWith('pharm-1');
  });

  it('findByUser passes userId from param', async () => {
    svc.findAll.mockResolvedValue([]);
    await controller.findByUser('pharm-2');
    expect(svc.findAll).toHaveBeenCalledWith('pharm-2');
  });

  it('createOrder charges the logged-in user, ignoring any userId in the body', async () => {
    svc.createOrder.mockResolvedValue({ _id: 'order-1' });
    await controller.createOrder(
      {
        drugIds: ['d-1', 'd-2'],
        quantities: { 'd-1': 2 },
        userId: 'someone-else',
        pharmacyId: 'pharm-1',
        withDelivery: true,
      },
      req('patient-1'),
    );
    expect(svc.createOrder).toHaveBeenCalledWith(
      ['d-1', 'd-2'],
      'patient-1',
      'pharm-1',
      { 'd-1': 2 },
      true,
      undefined,
    );
  });

  it('getOrders delegates userId param', async () => {
    svc.getOrdersByPharmacy.mockResolvedValue([{ _id: 'order-1' }]);
    const result = await controller.getOrders('pharm-1');
    expect(svc.getOrdersByPharmacy).toHaveBeenCalledWith('pharm-1');
    expect(result).toHaveLength(1);
  });

  it('delete passes the logged-in pharmacy so ownership can be checked', async () => {
    svc.delete.mockResolvedValue({ message: 'Deleted' });
    await controller.delete('stock-1', req('pharm-1'));
    expect(svc.delete).toHaveBeenCalledWith('stock-1', 'pharm-1');
  });
});
