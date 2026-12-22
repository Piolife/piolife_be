/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Session, SessionDocument } from './schema/session.schema';
import {
  BookSessionDto,
  CreateConsultationDto,
  CreatePrescriptionDto,
  CreateReviewDto,
} from './dto/create-session.dto';
import { User, UserDocument } from 'src/user/Schema/user.schema';
import { WalletService } from 'src/wallet/wallet.service';
import {
  MedicalIssue,
  MedicalIssueDocument,
} from 'src/medical-issues/schema/medical-issue.schema';
import { UserRole, BLOCKED_STATUSES } from 'src/user/enum/user.enum';
import * as moment from 'moment';

import { Review, ReviewDocument } from './schema/review.schema';
import {
  Consultations,
  ConsultationsDocument,
} from './schema/consultations.schema';
import {
  Prescription,
  PrescriptionDocument,
} from './schema/prescription.schema';
import { TransactionType } from 'src/wallet/schema/wallet.schema';
import { NotificationService } from 'src/services/notifications/notification.service';

// Never sent to the other party in a consultation: login secrets, bank
// details, and contact details (the PRD forbids exchanging contacts).
const PUBLIC_USER_EXCLUDE =
  '-password -bankDetails -fcmToken -googleId -email -phoneNumber -alternativePhoneNumber -alternatePhoneNumber';

@Injectable()
export class SessionsService {
  constructor(
    @InjectModel(Session.name) private sessionModel: Model<SessionDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(MedicalIssue.name)
    private medicalIssueModel: Model<MedicalIssueDocument>,
    private readonly walletService: WalletService,
    @InjectModel(Review.name)
    private readonly reviewModel: Model<ReviewDocument>,
    @InjectModel(Consultations.name)
    private readonly consultationModel: Model<ConsultationsDocument>,
    @InjectModel(Prescription.name)
    private readonly prescriptionModel: Model<PrescriptionDocument>,
    private readonly notificationService: NotificationService,
  ) {}

  async findMatchingPractitioners(dto: BookSessionDto): Promise<any> {
    const query: any = {
      role: UserRole.MEDICAL_PRACTITIONER,
      // PRD: a doctor collecting a payout is not available until they press OK
      payoutPending: { $ne: true },
      // Banned doctors and accounts being deleted are never offered to patients
      status: { $nin: BLOCKED_STATUSES },
    };

    if (dto.languageProficiency?.length) {
      query.languageProficiency = { $in: dto.languageProficiency };
    }

    if (dto.specialty?.length) {
      // PRD: a patient who picks "Others" is routed to a general medicine
      // doctor, who refers them on. Those doctors choose "General Medicine"
      // as their specialty.
      const matchSpecialties = [...dto.specialty];
      const others = await this.medicalIssueModel
        .find({ _id: { $in: dto.specialty } as any, name: /^others$/i })
        .lean();
      if (others.length) {
        const generalMedicine = await this.medicalIssueModel
          .find({ name: /^general medicine/i })
          .lean();
        matchSpecialties.push(...generalMedicine.map((g: any) => String(g._id)));
      }
      query.specialty = { $in: matchSpecialties };
    }

    let specialtyDetails: any[] = [];
    if (dto.specialty?.length) {
      specialtyDetails = await this.medicalIssueModel.find({
        _id: { $in: dto.specialty } as any,
      });

      // Only check wallet when a userId is provided (POST booking flow).
      // GET discovery calls from the frontend omit userId — frontend handles
      // payment separately before calling this endpoint.
      if (dto.userId) {
        const wallet = await this.walletService.getWalletByUserId(dto.userId);
        const totalCost = specialtyDetails.reduce(
          (sum, issue) => sum + (issue.price || 0),
          0,
        );
        const availableFunds =
          (wallet?.balance || 0) - (wallet?.reserved || 0) + (wallet?.loanBalance || 0);
        if (!wallet || availableFunds < totalCost) {
          throw new ForbiddenException(
            `Insufficient wallet funds. Required: ${totalCost}, Available: ${availableFunds}`,
          );
        }
      }
    }

    // ✅ Fetch practitioners (online first)
    const users = await this.userModel
      .find(query)
      .sort({ isOnline: -1 })

      .select(PUBLIC_USER_EXCLUDE)
      .lean();

    // ✅ Map specialties
    const specialtyMap = new Map(
      specialtyDetails.map((spec) => [spec._id.toString(), spec]),
    );

    const usersWithSpecialtyDetails = users.map((user) => ({
      ...user,
      specialty: Array.isArray(user.specialty)
        ? user.specialty.map((id) => id.toString())
        : [],
      specialtyDetails: Array.isArray(user.specialty)
        ? user.specialty
            .map((id) => specialtyMap.get(id.toString()))
            .filter(Boolean)
        : [],
    }));
    return usersWithSpecialtyDetails;
  }

  async bookSessionWithAnyPractitioner(dto: BookSessionDto) {
    const query: any = {
      role: UserRole.MEDICAL_PRACTITIONER,
      status: { $nin: BLOCKED_STATUSES },
    };

    if (dto.languageProficiency?.length) {
      query.languageProficiency = { $in: dto.languageProficiency };
    }

    if (dto.specialty?.length) {
      query.specialty = { $in: dto.specialty };
    }

    const matchedPractitioners = await this.userModel
      .find(query)
      .sort({ isOnline: -1 })

      .select(PUBLIC_USER_EXCLUDE)
      .lean();

    if (!matchedPractitioners.length) {
      throw new NotFoundException('No matching practitioners found');
    }

    const selectedPractitioner = matchedPractitioners[0];

    const savedSession = await this.saveSession({
      userId: dto.userId,
      practitionerId: selectedPractitioner._id,
      languageProficiency: dto.languageProficiency || [],
      specialty: dto.specialty || [],
    });

    return {
      message: 'Session successfully booked',
      session: savedSession,
      practitioner: selectedPractitioner,
    };
  }

  async saveSession(data: BookSessionDto) {
    const session = new this.sessionModel(data);
    return session.save();
  }

  async submitReview(dto: CreateReviewDto, practitionerId: string) {
    const session = await this.sessionModel.findById(dto.sessionId);

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    if (session.practitionerId !== practitionerId) {
      throw new ForbiddenException(
        'You are not authorized to review this session',
      );
    }

    if (session.reviewSubmitted) {
      throw new BadRequestException(
        'Review already submitted for this session',
      );
    }

    // Save review
    await this.reviewModel.create({
      sessionId: dto.sessionId,
      userId: session.userId,
      practitionerId,
      rating: dto.rating,
      review: dto.review,
    });

    // Transfer funds
    const totalCost = session.specialty?.length
      ? (
          await this.medicalIssueModel.find({ _id: { $in: session.specialty } as any })
        ).reduce((sum, issue) => sum + (issue.price || 0), 0)
      : 0;

    await this.walletService.transferFunds(
      session.userId,
      practitionerId,
      totalCost,
    );

    // Mark session as reviewed and completed
    session.reviewSubmitted = true;
    session.status = 'completed';
    await session.save();

    return { message: 'Review submitted and payment processed' };
  }

  async getPendingSessionsForPractitioner(practitionerId: string) {
    return this.sessionModel
      .find({
        practitionerId,
        reviewSubmitted: false,
        status: 'pending',
      })
      .lean();
  }

  async getSessionsForUser(userId: string) {
    const sessions = await this.sessionModel
      .find({
        $or: [{ userId }, { practitionerId: userId }],
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    // Collect all unique user + practitioner IDs
    const ids = new Set<string>();
    sessions.forEach((session) => {
      if (session.userId) ids.add(session.userId.toString());
      if (session.practitionerId) ids.add(session.practitionerId.toString());
    });

    // Fetch related users/practitioners with needed fields
    const users = await this.userModel
      .find(
        { _id: { $in: Array.from(ids) } as any },
        { _id: 1, firstName: 1, lastName: 1, userName: 1, profilePicture: 1 },
      )
      .lean();

    // Map userId => user details
    const userMap = users.reduce(
      (acc, user) => {
        acc[user._id.toString()] = {
          firstName: user.firstName,
          lastName: user.lastName,
          userName: user.username,
          profilePicture: user.profilePicture,
        };
        return acc;
      },
      {} as Record<
        string,
        {
          firstName?: string;
          lastName?: string;
          userName?: string;
          profilePicture?: any;
        }
      >,
    );

    // Build result grouped by year/month
    const result: Record<string, Record<string, any[]>> = {};

    sessions.forEach((session) => {
      const date = moment(session.createdAt);
      const year = date.format('YYYY');
      const month = date.format('MMMM');

      const userInfo = userMap[session.userId?.toString()] || {};
      const practitionerInfo =
        userMap[session.practitionerId?.toString()] || {};

      const formattedSession = {
        ...session,
        client: {
          id: session.userId,
          firstName: userInfo.firstName || null,
          lastName: userInfo.lastName || null,
          userName: userInfo.userName || null,
          profilePicture: userInfo.profilePicture || null,
        },
        practitioner: {
          id: session.practitionerId,
          firstName: practitionerInfo.firstName || null,
          lastName: practitionerInfo.lastName || null,
          userName: practitionerInfo.userName || null,
          profilePicture: practitionerInfo.profilePicture || null,
        },
      };

      if (!result[year]) result[year] = {};
      if (!result[year][month]) result[year][month] = [];

      result[year][month].push(formattedSession);
    });

    return result;
  }

  async getSessionsForPractitionerId(practitionerId: string) {
    return this.sessionModel
      .find({ practitionerId })
      .sort({ createdAt: -1 })
      .lean();
  }

  async getSessionWithReview(sessionId: string) {
    const session = await this.sessionModel.findById(sessionId).lean();

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    const review = await this.reviewModel.findOne({ sessionId }).lean();

    return {
      session,
      review: review || null,
    };
  }
  async create(
    createConsultationDto: CreateConsultationDto,
    userId: string,
  ): Promise<Consultations> {
    // The fee is set here from the issue prices (PRD: a price per health
    // issue), never taken from the client. The patient's wallet holds this
    // amount (wallet reserve) and the doctor is paid when the report is in.
    const issueIds = createConsultationDto.issueIds ?? [];
    if (!issueIds.length) {
      throw new BadRequestException('Select at least one health issue.');
    }
    const issues = await this.medicalIssueModel.find({ _id: { $in: issueIds } as any }).lean();
    if (issues.length !== new Set(issueIds).size) {
      throw new BadRequestException('One or more health issues were not found.');
    }
    const amount = issues.reduce((sum, i: any) => sum + (i.price ?? 0), 0);

    const { practitionerId: _ignored, status: _status, amount: _clientAmount, ...details } =
      createConsultationDto as any;
    const consultation = await this.consultationModel.create({
      ...details,
      userId,
      amount,
      status: 'pending',
    });
    return consultation;
  }

  /** Patient, the doctor on the consultation (or any doctor before one is assigned), or admin. */
  async assertConsultationParticipant(
    consultationId: string,
    user: { userId: string; role?: string },
  ): Promise<void> {
    const consultation = await this.consultationModel.findById(consultationId).lean();
    if (!consultation) throw new NotFoundException('Consultation not found');
    const me = user?.userId?.toString();
    const allowed =
      user?.role === 'admin' ||
      consultation.userId?.toString() === me ||
      (user?.role === UserRole.MEDICAL_PRACTITIONER &&
        (!consultation.practitionerId || consultation.practitionerId.toString() === me));
    if (!allowed) throw new ForbiddenException('Access denied.');
  }

  /** The doctor answers the call: record them on the consultation. */
  async doctorJoinsConsultation(consultationId: string, doctorId: string) {
    const consultation = await this.consultationModel.findById(consultationId).lean();
    if (!consultation) throw new NotFoundException('Consultation not found');
    if (consultation.status === 'completed') {
      throw new BadRequestException('This consultation is already completed.');
    }
    if (consultation.practitionerId && consultation.practitionerId.toString() !== doctorId) {
      throw new ForbiddenException('This consultation is assigned to another doctor.');
    }
    // Touches updatedAt, which starts the doctor's access to the patient's history
    return this.consultationModel
      .findByIdAndUpdate(consultationId, { practitionerId: doctorId }, { new: true })
      .lean();
  }

  /**
   * PRD "patient files" shown to the doctor during the call: patient ID,
   * the current consultation, the most recent previous one, and the medical
   * history grouped by what the patient consulted for. Only the doctor on
   * this consultation can open it.
   */
  async getPatientFile(consultationId: string, doctorId: string) {
    const consultation = await this.consultationModel.findById(consultationId).lean();
    if (!consultation) throw new NotFoundException('Consultation not found');
    if (consultation.practitionerId?.toString() !== doctorId) {
      throw new ForbiddenException('Only the doctor on this consultation can open the patient file.');
    }

    const patient: any = await this.userModel
      .findById(consultation.userId)
      .select('username firstName gender dateOfBirth')
      .lean();

    const records = await this.prescriptionModel
      .find({ userId: consultation.userId, consultationId: { $ne: consultationId } })
      .sort({ createdAt: -1 })
      .lean();

    const issueIds = [...new Set(records.map((r: any) => r.medicalIssueId).filter(Boolean))];
    const issues = await this.medicalIssueModel.find({ _id: { $in: issueIds } as any }).select('name').lean();
    const issueName = new Map(issues.map((i: any) => [String(i._id), i.name]));

    const doctorIds = [...new Set(records.map((r: any) => r.practitionerId).filter(Boolean))];
    const doctors = await this.userModel.find({ _id: { $in: doctorIds } as any }).select('username').lean();
    const doctorTag = new Map(doctors.map((d: any) => [String(d._id), d.username]));

    const history = records.map((r: any) => ({
      _id: r._id,
      date: r.createdAt,
      issue: issueName.get(String(r.medicalIssueId)) ?? 'General',
      doctorId: doctorTag.get(String(r.practitionerId)) ?? null,
      complaint: r.complaint || r.complain || '',
      diagnosis: r.diagnosis ?? '',
      prescription: r.prescription ?? '',
      advice: r.advice ?? '',
      referral: r.referral ?? '',
    }));

    const historyByIssue: Record<string, any[]> = {};
    for (const h of history) (historyByIssue[h.issue] ??= []).push(h);

    const age = patient?.dateOfBirth
      ? Math.floor((Date.now() - new Date(patient.dateOfBirth).getTime()) / (365.25 * 86400000))
      : null;

    return {
      patient: {
        patientId: patient?.username ?? null,
        firstName: patient?.firstName ?? null,
        gender: patient?.gender ?? null,
        age: Number.isFinite(age) ? age : null,
      },
      current: {
        issues: consultation.issues ?? [],
        callType: consultation.callType,
        language: consultation.language,
      },
      recent: history[0] ?? null,
      historyByIssue,
    };
  }

  /** PRD: a doctor may read a patient's history for two hours after consulting them. */
  async doctorHasRecentAccess(doctorId: string, patientId: string): Promise<boolean> {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const recent = await this.consultationModel.exists({
      userId: patientId,
      practitionerId: doctorId,
      updatedAt: { $gte: twoHoursAgo },
    } as any);
    return !!recent;
  }

  async markConsultationAwaitingPrescription(consultationId: string): Promise<any> {
    const result = await this.consultationModel.findByIdAndUpdate(
      consultationId,
      { status: 'awaiting_prescription' },
      { new: true },
    );
    if (!result) throw new Error('Consultation not found');
    return result;
  }

  async notifyDoctorForPrescription(consultationId: string): Promise<void> {
    const consultation = await this.consultationModel.findById(consultationId).lean();
    if (!consultation?.practitionerId) return;

    const doctor = await this.userModel
      .findById(consultation.practitionerId)
      .select('fcmToken firstName')
      .lean();

    if (!doctor?.fcmToken) return;

    await this.notificationService.sendToDevice(
      doctor.fcmToken,
      'Prescription Needed',
      'Your patient is waiting to view their prescription.',
      {
        type: 'prescription_request',
        consultationId,
        patientId: String(consultation.userId ?? ''),
        medicalIssueId: String(consultation.medicalIssueId ?? ''),
      },
    );
  }

  async getConsultationsByUser(userId: string): Promise<any> {
    // fetch consultations
    const consultations = await this.consultationModel.find({ userId }).lean();

    // extract unique practitioner + medical issue IDs (may be absent for
    // payment-only consultations awaiting a practitioner match)
    const practitionerIds = consultations
      .map((c) => c.practitionerId)
      .filter(Boolean);
    const medicalIssueIds = consultations
      .map((c) => c.medicalIssueId)
      .filter(Boolean);

    // fetch all related users
    const users = await this.userModel
      .find({
        _id: { $in: [userId, ...practitionerIds] } as any,
      })
      .select(PUBLIC_USER_EXCLUDE)
      .lean();

    // fetch all related medical issues
    const medicalIssues = await this.medicalIssueModel
      .find({
        _id: { $in: medicalIssueIds } as any,
      })
      .lean();

    // create maps for quick lookup
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));
    const issueMap = new Map(medicalIssues.map((m) => [m._id.toString(), m]));

    // attach user + practitioner + medicalIssue details
    return consultations.map((c) => ({
      ...c,
      user: userMap.get(c.userId.toString()) || null,
      practitioner: c.practitionerId
        ? userMap.get(c.practitionerId.toString()) || null
        : null,
      medicalIssue: c.medicalIssueId
        ? issueMap.get(c.medicalIssueId.toString()) || null
        : null,
    }));
  }

  async getConsultationsByPractitioner(practitionerId: string): Promise<any> {
    // Also look up consultations via prescriptions in case practitionerId
    // wasn't stamped on the consultation at creation time
    const prescriptions = await this.prescriptionModel
      .find({ practitionerId }, { consultationId: 1 })
      .lean();
    const consultationIdsFromRx = prescriptions
      .map((p) => p.consultationId)
      .filter(Boolean);

    const consultations = await this.consultationModel
      .find({
        $or: [
          { practitionerId },
          { _id: { $in: consultationIdsFromRx } as any },
        ],
      })
      .sort({ createdAt: -1 })
      .lean();

    const userIds = consultations.map((c) => c.userId);
    const users = await this.userModel
      .find({
        _id: { $in: [practitionerId, ...userIds] } as any,
      })
      .select(PUBLIC_USER_EXCLUDE)
      .lean();

    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    return consultations.map((c) => ({
      ...c,
      user: userMap.get(c.userId.toString()) || null,
      practitioner: c.practitionerId
        ? userMap.get(c.practitionerId.toString()) || null
        : null,
    }));
  }

  async createPrescription(dto: CreatePrescriptionDto): Promise<Prescription> {
    // patientId is an alias for userId sent by writePrescription.tsx
    const userId = dto.userId ?? dto.patientId;
    const { practitionerId } = dto;
    // medicalIssueId may arrive as an empty string — treat it as absent
    let medicalIssueId: string | undefined =
      dto.medicalIssueId && dto.medicalIssueId.trim() !== ''
        ? dto.medicalIssueId
        : undefined;

    if (!userId || !practitionerId) {
      throw new BadRequestException('UserId and PractitionerId are required.');
    }

    // A report always belongs to a paid consultation of this patient, and is
    // written once — it is what pays the doctor.
    if (!dto.consultationId) {
      throw new BadRequestException('consultationId is required.');
    }
    const consultation = await this.consultationModel.findById(dto.consultationId).lean();
    if (!consultation) throw new NotFoundException('Consultation not found.');
    if (consultation.userId?.toString() !== userId.toString()) {
      throw new BadRequestException('This consultation belongs to another patient.');
    }
    if (consultation.status === 'completed') {
      throw new BadRequestException('A report has already been submitted for this consultation.');
    }
    if (consultation.practitionerId && consultation.practitionerId.toString() !== practitionerId.toString()) {
      throw new ForbiddenException('This consultation is assigned to another doctor.');
    }

    // If medicalIssueId wasn't passed, fall back to the value stored on the consultation
    if (!medicalIssueId) {
      const raw = consultation.medicalIssueId ?? consultation.issueIds?.[0];
      if (raw) medicalIssueId = raw.toString();
    }

    // Normalise field aliases from frontend
    const complain = dto.complaint ?? dto.complain ?? '';
    const advice = dto.prognosis ?? dto.advice ?? '';
    const diagnosis = dto.diagnosis ?? '';

    // Capture the patient's held fee and pay the doctor their share of it.
    // No hold, no payment: the doctor is never paid money the patient did not pay.
    const feeAmount = await this.walletService.capture(userId, dto.consultationId);

    const practitionerWallet =
      await this.walletService.getWalletByUserId(practitionerId);
    if (!practitionerWallet) {
      throw new NotFoundException('Practitioner wallet not found.');
    }

    if (feeAmount > 0) {
      const doctorShare = Math.floor(feeAmount * 0.5);
      practitionerWallet.balance += doctorShare;
      practitionerWallet.transactions.push({
        amount: doctorShare,
        type: TransactionType.CONSULTATION_FEE,
        description: `Consultation fee (50% of PC ${feeAmount})`,
        timestamp: new Date(),
      });
      await practitionerWallet.save();
    }

    // Always increment consultation count when a prescription is submitted,
    // regardless of fee (free consultations still count toward the doctor's total)
    await this.userModel.updateOne(
      { _id: practitionerId as any },
      { $inc: { consultationCount: 1 } },
    );

    // Mark the consultation as completed and stamp the doctor on it
    await this.consultationModel.findByIdAndUpdate(dto.consultationId, {
      status: 'completed',
      practitionerId,
    });

    // Save the prescription with all fields
    const prescription = new this.prescriptionModel({
      userId,
      practitionerId,
      medicalIssueId: medicalIssueId ?? null,
      consultationId: dto.consultationId ?? null,
      complain,
      complaint: dto.complaint ?? '',
      diagnosis,
      prescription: dto.prescription,
      advice,
      prognosis: dto.prognosis ?? '',
      referral: dto.referral ?? '',
    });

    return prescription.save();
  }

  async getPrescriptionByConsultationId(consultationId: string): Promise<any> {
    return this.prescriptionModel.findOne({ consultationId }).lean();
  }

  async getPrescriptionsByUser(userId: string): Promise<any> {
    // Fetch prescriptions for this user
    const prescriptions = await this.prescriptionModel.find({ userId }).lean();

    // Collect practitioner IDs from prescriptions
    const practitionerIds = prescriptions.map((p) => p.practitionerId);

    // Fetch all practitioners in one query
    const practitioners = await this.userModel
      .find({ _id: { $in: practitionerIds } as any })
      .select(PUBLIC_USER_EXCLUDE)
      .lean();

    // Map for quick lookup
    const practitionerMap = new Map(
      practitioners.map((p) => [p._id.toString(), p]),
    );

    // Attach practitioner details
    return prescriptions.map((p) => ({
      ...p,
      practitioner: practitionerMap.get(p.practitionerId.toString()) || null,
    }));
  }

  async getPrescriptionsByPractitioner(practitionerId: string): Promise<any> {
    // Fetch prescriptions written by this practitioner
    const prescriptions = await this.prescriptionModel
      .find({ practitionerId })
      .lean();

    // Collect user IDs from prescriptions
    const userIds = prescriptions.map((p) => p.userId);

    // Fetch all users in one query
    const users = await this.userModel.find({ _id: { $in: userIds } as any }).select(PUBLIC_USER_EXCLUDE)
      .lean();

    // Map for quick lookup
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    // Attach user details
    return prescriptions.map((p) => ({
      ...p,
      user: userMap.get(p.userId.toString()) || null,
    }));
  }
}
