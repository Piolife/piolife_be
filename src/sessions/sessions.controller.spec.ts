import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

const req = (userId: string, role?: string) => ({ user: { userId, role } } as any);
const doctorReq = (userId: string) => req(userId, 'medical_practitioner');

describe('SessionsController', () => {
  let controller: SessionsController;

  const svc = {
    findMatchingPractitioners: jest.fn(),
    bookSessionWithAnyPractitioner: jest.fn(),
    submitReview: jest.fn(),
    create: jest.fn(),
    getConsultationsByUser: jest.fn(),
    getConsultationsByPractitioner: jest.fn(),
    createPrescription: jest.fn(),
    getPrescriptionsByUser: jest.fn(),
    getPrescriptionsByPractitioner: jest.fn(),
    getPendingSessionsForPractitioner: jest.fn(),
    getSessionWithReview: jest.fn(),
    getSessionsForUser: jest.fn(),
    getSessionsForPractitionerId: jest.fn(),
    doctorHasRecentAccess: jest.fn(),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SessionsController],
      providers: [{ provide: SessionsService, useValue: svc }],
    }).compile();
    controller = module.get<SessionsController>(SessionsController);
  });

  afterEach(() => jest.clearAllMocks());

  // ── Practitioners ─────────────────────────────────────────────────────────

  it('getMatchingPractitionersQuery builds dto from query params and delegates', async () => {
    svc.findMatchingPractitioners.mockResolvedValue([{ _id: 'doc-1' }]);
    const result = await controller.getMatchingPractitionersQuery('issue-1,issue-2', 'English', 'patient-1');
    expect(svc.findMatchingPractitioners).toHaveBeenCalledWith(
      expect.objectContaining({
        specialty: ['issue-1', 'issue-2'],
        userId: 'patient-1',
      }),
    );
    expect(result).toHaveLength(1);
  });

  it('bookSession delegates dto to service', async () => {
    svc.bookSessionWithAnyPractitioner.mockResolvedValue({ message: 'Session successfully booked' });
    const result = await controller.bookSession({ userId: 'p-1', specialty: ['cardio'] } as any);
    expect(svc.bookSessionWithAnyPractitioner).toHaveBeenCalled();
    expect(result.message).toContain('booked');
  });

  // ── submitReview ──────────────────────────────────────────────────────────

  it('submitReview throws BadRequestException when practitionerId is missing', async () => {
    await expect(
      controller.submitReview({ sessionId: 's-1', rating: 5, review: '' } as any),
    ).rejects.toThrow(BadRequestException);
    expect(svc.submitReview).not.toHaveBeenCalled();
  });

  it('submitReview delegates to service when practitionerId is present', async () => {
    svc.submitReview.mockResolvedValue({ message: 'Review submitted and payment processed' });
    const result = await controller.submitReview({
      sessionId: 's-1',
      rating: 5,
      review: 'great',
      practitionerId: 'doc-1',
    } as any);
    expect(svc.submitReview).toHaveBeenCalledWith(
      expect.objectContaining({ practitionerId: 'doc-1' }),
      'doc-1',
    );
    expect(result.message).toContain('Review');
  });

  // ── Consultations ─────────────────────────────────────────────────────────

  it('createConsultation injects userId from request', async () => {
    svc.create.mockResolvedValue({ _id: 'c-1', status: 'pending' });
    const result = await controller.createConsultation(
      { practitionerId: 'doc-1', medicalIssueId: 'issue-1' } as any,
      req('patient-1'),
    );
    expect(svc.create).toHaveBeenCalledWith(
      expect.objectContaining({ practitionerId: 'doc-1' }),
      'patient-1',
    );
    expect(result).toMatchObject({ status: 'pending' });
  });

  // ── Prescriptions ─────────────────────────────────────────────────────────

  it('createPrescription throws when userId is missing from dto', async () => {
    await expect(
      controller.createPrescription({ prescription: [] } as any, doctorReq('doc-1')),
    ).rejects.toThrow(BadRequestException);
  });

  it('createPrescription sets practitionerId from request and delegates', async () => {
    svc.createPrescription.mockResolvedValue({ _id: 'rx-1' });
    const dto: any = { userId: 'patient-1', prescription: ['Amox'] };
    await controller.createPrescription(dto, doctorReq('doc-1'));
    expect(dto.practitionerId).toBe('doc-1');
    expect(svc.createPrescription).toHaveBeenCalledWith(
      expect.objectContaining({ practitionerId: 'doc-1', userId: 'patient-1' }),
    );
  });

  it('createPrescription refuses anyone who is not a doctor (the report is what pays the doctor)', async () => {
    await expect(
      controller.createPrescription({ userId: 'patient-1', prescription: 'x' } as any, req('patient-1', 'client')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.createPrescription).not.toHaveBeenCalled();
  });

  // ── Medical records access ───────────────────────────────────────────────

  describe('medical history access', () => {
    it('the patient can read their own history', async () => {
      svc.getPrescriptionsByUser.mockResolvedValue([]);
      await controller.getPrescriptionsByUser('patient-1', req('patient-1', 'client'));
      expect(svc.getPrescriptionsByUser).toHaveBeenCalledWith('patient-1');
    });

    it("a doctor can read it only around a consultation with that patient", async () => {
      svc.doctorHasRecentAccess.mockResolvedValueOnce(true);
      svc.getPrescriptionsByUser.mockResolvedValue([]);
      await controller.getPrescriptionsByUser('patient-1', doctorReq('doc-1'));
      expect(svc.doctorHasRecentAccess).toHaveBeenCalledWith('doc-1', 'patient-1');

      svc.doctorHasRecentAccess.mockResolvedValueOnce(false);
      await expect(controller.getPrescriptionsByUser('patient-1', doctorReq('doc-2'))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it("nobody else can read someone's consultations", async () => {
      await expect(controller.getConsultationsByUser('patient-1', req('someone', 'client'))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        controller.getConsultationsByPractitioner('doc-1', req('someone', 'client')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
