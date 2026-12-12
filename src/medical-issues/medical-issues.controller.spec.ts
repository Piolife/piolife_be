import { Test, TestingModule } from '@nestjs/testing';
import { MedicalIssuesController } from './medical-issues.controller';
import { MedicalIssuesService } from './medical-issues.service';

describe('MedicalIssuesController', () => {
  let controller: MedicalIssuesController;

  const svc = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MedicalIssuesController],
      providers: [{ provide: MedicalIssuesService, useValue: svc }],
    }).compile();
    controller = module.get<MedicalIssuesController>(MedicalIssuesController);
  });

  afterEach(() => jest.clearAllMocks());

  it('create delegates to service', async () => {
    svc.create.mockResolvedValue({ _id: 'i-1', name: 'Malaria' });
    const result = await controller.create({ name: 'Malaria', price: 5000 } as any);
    expect(svc.create).toHaveBeenCalledWith({ name: 'Malaria', price: 5000 });
    expect(result).toMatchObject({ name: 'Malaria' });
  });

  it('findAll returns all issues', async () => {
    svc.findAll.mockResolvedValue([{ _id: 'i-1' }, { _id: 'i-2' }]);
    const result = await controller.findAll();
    expect(result).toHaveLength(2);
  });

  it('findOne delegates id to service', async () => {
    svc.findOne.mockResolvedValue({ _id: 'i-1', name: 'Typhoid' });
    const result = await controller.findOne('i-1');
    expect(svc.findOne).toHaveBeenCalledWith('i-1');
    expect(result).toMatchObject({ name: 'Typhoid' });
  });

  it('update delegates id and dto to service', async () => {
    svc.update.mockResolvedValue({ _id: 'i-1', name: 'Updated' });
    await controller.update('i-1', { name: 'Updated' } as any);
    expect(svc.update).toHaveBeenCalledWith('i-1', { name: 'Updated' });
  });

  it('delete delegates id to service', async () => {
    svc.delete.mockResolvedValue({ message: 'Issue deleted successfully' });
    const result = await controller.delete('i-1');
    expect(svc.delete).toHaveBeenCalledWith('i-1');
    expect(result.message).toMatch(/deleted/i);
  });
});
