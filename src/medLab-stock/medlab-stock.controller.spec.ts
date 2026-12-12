import { Test, TestingModule } from '@nestjs/testing';
import { MedLabStockController } from './medlab-stock.controller';
import { MedLabStockService } from './medlab-stock.service';

const req = (userId: string) => ({ user: { userId } } as any);

describe('MedLabStockController', () => {
  let controller: MedLabStockController;

  const svc = {
    create: jest.fn(),
    findAll: jest.fn(),
    findByUser: jest.fn(),
    findOne: jest.fn(),
    updateStock: jest.fn(),
    delete: jest.fn(),
    createLabOrder: jest.fn(),
    getOrdersByLab: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MedLabStockController],
      providers: [{ provide: MedLabStockService, useValue: svc }],
    }).compile();
    controller = module.get<MedLabStockController>(MedLabStockController);
  });

  afterEach(() => jest.clearAllMocks());

  it('create passes dto and userId from request', async () => {
    svc.create.mockResolvedValue({ _id: 'test-1' });
    await controller.create({ name: 'FBC' } as any, req('lab-1'));
    expect(svc.create).toHaveBeenCalledWith({ name: 'FBC' }, 'lab-1');
  });

  it('findAll passes userId from request', async () => {
    svc.findAll.mockResolvedValue([{ _id: 'test-1' }]);
    await controller.findAll(req('lab-1'));
    expect(svc.findAll).toHaveBeenCalledWith('lab-1');
  });

  it('findByUser passes userId param', async () => {
    svc.findByUser.mockResolvedValue([{ _id: 'test-1' }]);
    await controller.findByUser('lab-2');
    expect(svc.findByUser).toHaveBeenCalledWith('lab-2');
  });

  it('createLabOrder charges the logged-in user, ignoring any userId in the body', async () => {
    svc.createLabOrder.mockResolvedValue({ _id: 'order-1' });
    const dto = { testIds: ['t-1'], userId: 'someone-else', labId: 'lab-1', diagnosisNote: 'routine' };
    await controller.createLabOrder(dto as any, { user: { userId: 'patient-1' } } as any);
    expect(svc.createLabOrder).toHaveBeenCalledWith({ ...dto, userId: 'patient-1' });
  });

  it('getOrdersByLab delegates userId param', async () => {
    svc.getOrdersByLab.mockResolvedValue([{ _id: 'order-1' }]);
    const result = await controller.getOrdersByLab('lab-1');
    expect(svc.getOrdersByLab).toHaveBeenCalledWith('lab-1');
    expect(result).toHaveLength(1);
  });
});
