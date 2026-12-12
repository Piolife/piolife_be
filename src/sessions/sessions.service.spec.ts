import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { SessionsService } from './sessions.service';
import { Session } from './schema/session.schema';
import { Review } from './schema/review.schema';
import { Consultations } from './schema/consultations.schema';
import { Prescription } from './schema/prescription.schema';
import { User } from '../user/Schema/user.schema';
import { MedicalIssue } from '../medical-issues/schema/medical-issue.schema';
import { WalletService } from '../wallet/wallet.service';
import { NotificationService } from '../services/notifications/notification.service';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const saved = (fields: object) => ({ ...fields, save: jest.fn().mockResolvedValue(fields) } as any);

// Model mock that supports both static methods AND being used as a constructor
const makeMockModel = (defaultSaveResult?: object): any => {
  const ctor: any = jest.fn().mockImplementation(function (this: any, data: any) {
    Object.assign(this, data);
    this.save = jest.fn().mockResolvedValue(defaultSaveResult ?? data);
  });
  ctor.find = jest.fn();
  ctor.findById = jest.fn();
  ctor.findOne = jest.fn();
  ctor.create = jest.fn();
  ctor.findByIdAndUpdate = jest.fn().mockResolvedValue(undefined);
  return ctor;
};
const lean = (data: any) => ({ lean: jest.fn().mockResolvedValue(data) });
// A query that can be awaited directly or via .lean()
const query = (data: any) => ({ lean: jest.fn().mockResolvedValue(data), then: (ok: any, err: any) => Promise.resolve(data).then(ok, err) });
// find().sort().select().lean() — select() strips private fields from doctor records
const sortLean = (data: any) => ({
  sort: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue(lean(data)), ...lean(data) }),
});

describe('SessionsService', () => {
  let service: SessionsService;

  const walletSvc = {
    getWalletByUserId: jest.fn(),
    transferFunds: jest.fn().mockResolvedValue(undefined),
    capture: jest.fn().mockResolvedValue(0),
  };

  // sessionModel & prescriptionModel need to support `new Model(data).save()` + static methods
  const sessionModel: any = makeMockModel();
  const prescriptionModel: any = makeMockModel();

  const userModel: any = { find: jest.fn(), updateOne: jest.fn().mockResolvedValue(undefined) };
  const medicalIssueModel: any = { find: jest.fn().mockImplementation(() => query([])), findById: jest.fn() };
  const reviewModel: any = { create: jest.fn().mockResolvedValue(undefined) };
  const consultationModel: any = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn().mockResolvedValue(undefined),
  };
  // findById(...).lean() for a consultation
  const consultationIs = (fields: object | null) =>
    consultationModel.findById.mockReturnValue({ lean: () => Promise.resolve(fields) });

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: WalletService, useValue: walletSvc },
        { provide: getModelToken(Session.name), useValue: sessionModel },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(MedicalIssue.name), useValue: medicalIssueModel },
        { provide: getModelToken(Review.name), useValue: reviewModel },
        { provide: getModelToken(Consultations.name), useValue: consultationModel },
        { provide: getModelToken(Prescription.name), useValue: prescriptionModel },
        { provide: NotificationService, useValue: { sendToDevice: jest.fn() } },
      ],
    }).compile();
    service = module.get<SessionsService>(SessionsService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── findMatchingPractitioners ─────────────────────────────────────────────

  describe('findMatchingPractitioners', () => {
    it('throws ForbiddenException when wallet balance < specialty cost', async () => {
      medicalIssueModel.find.mockReturnValue(query([{ _id: 'issue-1', price: 5000 }]));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: 100, loanBalance: 0 });
      userModel.find.mockReturnValue(sortLean([]));

      await expect(
        service.findMatchingPractitioners({ userId: 'patient-1', specialty: ['issue-1'] }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('skips wallet check when no userId provided (discovery mode)', async () => {
      userModel.find.mockReturnValue(sortLean([{ _id: 'doc-1', specialty: [] }]));
      medicalIssueModel.find.mockReturnValue(query([]));

      const result = await service.findMatchingPractitioners({ specialty: [], userId: undefined } as any);
      expect(Array.isArray(result)).toBe(true);
      expect(walletSvc.getWalletByUserId).not.toHaveBeenCalled();
    });

    it('passes when combined balance+loan covers specialty cost', async () => {
      medicalIssueModel.find.mockReturnValue(query([{ _id: 'i-1', price: 3000 }]));
      walletSvc.getWalletByUserId.mockResolvedValue({ balance: 1000, loanBalance: 2000 });
      userModel.find.mockReturnValue(sortLean([]));

      await expect(
        service.findMatchingPractitioners({ userId: 'patient-1', specialty: ['i-1'] }),
      ).resolves.toBeDefined();
    });
  });

  // ── bookSessionWithAnyPractitioner ────────────────────────────────────────

  describe('bookSessionWithAnyPractitioner', () => {
    it('throws NotFoundException when no practitioners match', async () => {
      userModel.find.mockReturnValue(sortLean([]));

      await expect(
        service.bookSessionWithAnyPractitioner({ userId: 'p-1', specialty: ['cardio'] }),
      ).rejects.toThrow(NotFoundException);
    });

    it('books with the first available practitioner', async () => {
      const practitioner = { _id: 'doc-1', role: 'medical_practitioner' };
      userModel.find.mockReturnValue(sortLean([practitioner]));

      const sessData = { _id: 'sess-1', userId: 'p-1', practitionerId: 'doc-1' };
      // saveSession uses `new this.sessionModel(data).save()`
      sessionModel.mockImplementation(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = jest.fn().mockResolvedValue(sessData);
      });

      const result = await service.bookSessionWithAnyPractitioner({
        userId: 'p-1',
        specialty: ['cardio'],
      });

      expect(result).toMatchObject({ message: 'Session successfully booked' });
      expect(result.practitioner).toEqual(practitioner);
    });
  });

  // ── submitReview ──────────────────────────────────────────────────────────

  describe('submitReview', () => {
    it('throws NotFoundException when session is not found', async () => {
      sessionModel.findById.mockResolvedValue(null);
      await expect(
        service.submitReview({ sessionId: 'bad', rating: 5, review: '' } as any, 'doc-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ForbiddenException when practitioner does not own session', async () => {
      sessionModel.findById.mockResolvedValue(
        saved({ _id: 'sess-1', practitionerId: 'other-doc', reviewSubmitted: false }),
      );
      await expect(
        service.submitReview({ sessionId: 'sess-1', rating: 5, review: '' } as any, 'doc-1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws BadRequestException when review already submitted', async () => {
      sessionModel.findById.mockResolvedValue(
        saved({ _id: 'sess-1', practitionerId: 'doc-1', reviewSubmitted: true }),
      );
      await expect(
        service.submitReview({ sessionId: 'sess-1', rating: 4, review: '' } as any, 'doc-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('transfers funds and marks session completed on valid review', async () => {
      const session = saved({
        _id: 'sess-1',
        userId: 'patient-1',
        practitionerId: 'doc-1',
        reviewSubmitted: false,
        status: 'pending',
        specialty: ['issue-1'],
      });
      sessionModel.findById.mockResolvedValue(session);
      medicalIssueModel.find.mockReturnValue(query([{ _id: 'issue-1', price: 2000 }]));
      walletSvc.transferFunds.mockResolvedValue(undefined);

      const result = await service.submitReview(
        { sessionId: 'sess-1', rating: 5, review: 'great' } as any,
        'doc-1',
      );

      expect(walletSvc.transferFunds).toHaveBeenCalledWith('patient-1', 'doc-1', 2000);
      expect(session.reviewSubmitted).toBe(true);
      expect(session.status).toBe('completed');
      expect(result.message).toBe('Review submitted and payment processed');
    });
  });

  // ── create consultation ───────────────────────────────────────────────────

  describe('findMatchingPractitioners — "Others"', () => {
    it('adds general medicine doctors when the patient picks "Others"', async () => {
      medicalIssueModel.find
        .mockReturnValueOnce(query([{ _id: 'others', name: 'Others' }])) // is "Others" selected?
        .mockReturnValueOnce(query([{ _id: 'gm', name: 'General Medicine' }])) // general medicine ids
        .mockReturnValue(query([]));
      userModel.find.mockReturnValue(sortLean([{ _id: 'doc-gp', specialty: ['gm'] }]));

      await service.findMatchingPractitioners({ specialty: ['others'] } as any);

      const userQuery = userModel.find.mock.calls[0][0];
      expect(userQuery.specialty).toEqual({ $in: ['others', 'gm'] });
      expect(userQuery.payoutPending).toEqual({ $ne: true });
    });

    it('leaves other issues unchanged', async () => {
      medicalIssueModel.find.mockReturnValue(query([]));
      userModel.find.mockReturnValue(sortLean([]));

      await service.findMatchingPractitioners({ specialty: ['ear'] } as any);

      expect(userModel.find.mock.calls[0][0].specialty).toEqual({ $in: ['ear'] });
    });
  });

  describe('create (consultation)', () => {
    it('prices the consultation from its issues and ignores client-set price, status and doctor', async () => {
      medicalIssueModel.find.mockReturnValueOnce({
        lean: () => Promise.resolve([{ _id: 'ear', price: 1500 }, { _id: 'nose', price: 1500 }]),
      });
      consultationModel.create.mockImplementation(async (data: any) => ({ _id: 'c-1', ...data }));

      const result: any = await service.create(
        { issueIds: ['ear', 'nose'], amount: 1, status: 'completed', practitionerId: 'doc-1' } as any,
        'patient-1',
      );

      expect(consultationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'patient-1', amount: 3000, status: 'pending' }),
      );
      expect(consultationModel.create.mock.calls[0][0]).not.toHaveProperty('practitionerId');
      expect(result.amount).toBe(3000);
    });

    it('rejects a consultation with no issues or an unknown issue', async () => {
      await expect(service.create({ issueIds: [] } as any, 'patient-1')).rejects.toThrow(BadRequestException);
      medicalIssueModel.find.mockReturnValueOnce({ lean: () => Promise.resolve([{ _id: 'ear', price: 1500 }]) });
      await expect(service.create({ issueIds: ['ear', 'fake'] } as any, 'patient-1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ── createPrescription ────────────────────────────────────────────────────

  describe('createPrescription', () => {
    const report = (extra: object = {}) =>
      ({ userId: 'patient-1', practitionerId: 'doc-1', consultationId: 'c-1', prescription: 'Paracetamol', ...extra }) as any;
    const savedRx = { _id: 'rx-1', userId: 'patient-1', practitionerId: 'doc-1' };

    beforeEach(() => {
      prescriptionModel.mockImplementation(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = jest.fn().mockResolvedValue(savedRx);
      });
      walletSvc.capture.mockResolvedValue(0);
    });

    it('throws BadRequestException when userId or practitionerId is missing', async () => {
      await expect(service.createPrescription(report({ userId: undefined }))).rejects.toThrow(BadRequestException);
      await expect(service.createPrescription(report({ practitionerId: undefined }))).rejects.toThrow(
        BadRequestException,
      );
    });

    it('requires a consultation of this patient that is not yet completed', async () => {
      await expect(service.createPrescription(report({ consultationId: undefined }))).rejects.toThrow(
        BadRequestException,
      );
      consultationIs(null);
      await expect(service.createPrescription(report())).rejects.toThrow(NotFoundException);
      consultationIs({ userId: 'someone-else', status: 'awaiting_prescription' });
      await expect(service.createPrescription(report())).rejects.toThrow(BadRequestException);
      consultationIs({ userId: 'patient-1', status: 'completed' });
      await expect(service.createPrescription(report())).rejects.toThrow(BadRequestException);
      consultationIs({ userId: 'patient-1', status: 'pending', practitionerId: 'doc-2' });
      await expect(service.createPrescription(report())).rejects.toThrow(ForbiddenException);
    });

    it('pays the doctor 50% of the fee held from the patient, and counts the consultation', async () => {
      consultationIs({ userId: 'patient-1', status: 'awaiting_prescription', issueIds: ['ear'] });
      walletSvc.capture.mockResolvedValue(3000);
      const practitionerWallet = saved({ balance: 1000, transactions: [] });
      walletSvc.getWalletByUserId.mockResolvedValue(practitionerWallet);

      const result = await service.createPrescription(report());

      expect(walletSvc.capture).toHaveBeenCalledWith('patient-1', 'c-1');
      expect(practitionerWallet.balance).toBe(2500);
      expect(userModel.updateOne).toHaveBeenCalledWith({ _id: 'doc-1' }, { $inc: { consultationCount: 1 } });
      expect(consultationModel.findByIdAndUpdate).toHaveBeenCalledWith('c-1', {
        status: 'completed',
        practitionerId: 'doc-1',
      });
      expect(result).toEqual(savedRx);
    });

    it('never pays the doctor when no fee was held from the patient', async () => {
      consultationIs({ userId: 'patient-1', status: 'awaiting_prescription', issueIds: ['ear'] });
      walletSvc.capture.mockResolvedValue(0);
      medicalIssueModel.findById.mockResolvedValue({ price: 3500 });
      const practitionerWallet = saved({ balance: 1000, transactions: [] });
      walletSvc.getWalletByUserId.mockResolvedValue(practitionerWallet);

      await service.createPrescription(report());

      expect(practitionerWallet.balance).toBe(1000);
      expect(practitionerWallet.transactions).toHaveLength(0);
    });

    it('throws NotFoundException when the doctor has no wallet', async () => {
      consultationIs({ userId: 'patient-1', status: 'pending' });
      walletSvc.getWalletByUserId.mockResolvedValue(null);
      await expect(service.createPrescription(report())).rejects.toThrow(NotFoundException);
    });
  });
});
