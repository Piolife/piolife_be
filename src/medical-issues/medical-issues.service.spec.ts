import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { MedicalIssuesService } from './medical-issues.service';
import { MedicalIssue } from './schema/medical-issue.schema';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saved = (fields: object) => ({ ...fields, save: jest.fn().mockResolvedValue(fields) } as any);

// Mongoose model mock that supports both static methods (findOne, find, etc.)
// and being called as a constructor (new issueModel(dto).save())
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const makeMockModel = (saveFn: jest.Mock) => {
  const Ctor: any = jest.fn().mockImplementation(function (this: any, data: any) {
    Object.assign(this, data);
    this.save = saveFn;
  });
  Ctor.findOne = jest.fn();
  Ctor.find = jest.fn();
  Ctor.findById = jest.fn();
  Ctor.findByIdAndDelete = jest.fn();
  return Ctor;
};

describe('MedicalIssuesService', () => {
  let service: MedicalIssuesService;
  let issueModel: any;
  let saveMock: jest.Mock;

  beforeAll(async () => {
    saveMock = jest.fn();
    issueModel = makeMockModel(saveMock);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicalIssuesService,
        { provide: getModelToken(MedicalIssue.name), useValue: issueModel },
      ],
    }).compile();
    service = module.get<MedicalIssuesService>(MedicalIssuesService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    saveMock.mockReset();
  });

  // ── create ────────────────────────────────────────────────────────────────

  describe('create', () => {
    it('throws BadRequestException when name already exists', async () => {
      issueModel.findOne.mockResolvedValue({ _id: 'existing', name: 'Malaria' });
      await expect(
        service.create({ name: 'Malaria', price: 2000 } as any),
      ).rejects.toThrow(BadRequestException);
    });

    it('saves and returns the new medical issue', async () => {
      issueModel.findOne.mockResolvedValue(null);
      saveMock.mockResolvedValue({ _id: 'issue-1', name: 'Typhoid', price: 3000 });

      const result = await service.create({ name: 'Typhoid', price: 3000 } as any);
      expect(result).toMatchObject({ name: 'Typhoid' });
    });
  });

  // ── findAll ───────────────────────────────────────────────────────────────

  describe('findAll', () => {
    it('returns all issues sorted by _id desc', async () => {
      const issues = [{ _id: 'i-2', name: 'Fever' }, { _id: 'i-1', name: 'Cough' }];
      issueModel.find.mockReturnValue({ sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(issues) }) });

      const result = await service.findAll();
      expect(result).toHaveLength(2);
    });
  });

  // ── findOne ───────────────────────────────────────────────────────────────

  describe('findOne', () => {
    it('returns the issue when found', async () => {
      issueModel.findById.mockResolvedValue({ _id: 'i-1', name: 'Malaria', price: 5000 });
      const result = await service.findOne('i-1');
      expect(result).toMatchObject({ name: 'Malaria' });
    });

    it('throws NotFoundException for unknown id', async () => {
      issueModel.findById.mockResolvedValue(null);
      await expect(service.findOne('bad-id')).rejects.toThrow(NotFoundException);
    });
  });

  // ── update ────────────────────────────────────────────────────────────────

  describe('update', () => {
    it('throws NotFoundException when issue does not exist', async () => {
      issueModel.findById.mockResolvedValue(null);
      await expect(service.update('bad-id', { name: 'X' } as any)).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when new name conflicts with existing', async () => {
      issueModel.findById.mockResolvedValue(saved({ _id: 'i-1', name: 'Malaria' }));
      issueModel.findOne.mockResolvedValue({ _id: 'i-2', name: 'Typhoid' });

      await expect(
        service.update('i-1', { name: 'Typhoid' } as any),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── delete ────────────────────────────────────────────────────────────────

  describe('delete', () => {
    it('throws NotFoundException when issue does not exist', async () => {
      issueModel.findByIdAndDelete.mockResolvedValue(null);
      await expect(service.delete('bad-id')).rejects.toThrow(NotFoundException);
    });

    it('returns success message when deleted', async () => {
      issueModel.findByIdAndDelete.mockResolvedValue({ _id: 'i-1' });
      const result = await service.delete('i-1');
      expect(result.message).toMatch(/deleted/i);
    });
  });
});
