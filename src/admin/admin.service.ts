import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from '../user/Schema/user.schema';
import { Wallet, WalletDocument } from '../wallet/schema/wallet.schema';
import { Consultations, ConsultationsDocument } from '../sessions/schema/consultations.schema';
import { Loan, LoanDocument } from '../loan/schema/loan.schema';
import { EmergencyStock, EmergencyStockDocument } from '../emergency/schema/emergency.schema';
import { AdminAlert, AdminAlertDocument } from './schema/admin-alert.schema';
import { Payout, PayoutDocument, PayoutStatus } from '../wallet/schema/payout.schema';
import { TransactionType } from '../wallet/schema/wallet.schema';
import { NotificationService } from '../services/notifications/notification.service';

@Injectable()
export class AdminService {
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Wallet.name) private walletModel: Model<WalletDocument>,
    @InjectModel(Consultations.name) private consultationModel: Model<ConsultationsDocument>,
    @InjectModel(Loan.name) private loanModel: Model<LoanDocument>,
    @InjectModel(EmergencyStock.name) private emergencyModel: Model<EmergencyStockDocument>,
    @InjectModel(AdminAlert.name) private alertModel: Model<AdminAlertDocument>,
    @InjectModel(Payout.name) private payoutModel: Model<PayoutDocument>,
    private readonly notificationService: NotificationService,
  ) {}

  // ── Alerts raised from the app ────────────────────────────────────────────
  async createAlert(userId: string, message: string, consultationId?: string) {
    const user = await this.userModel.findById(userId).select('firstName lastName role').lean();
    const alert = await this.alertModel.create({
      userId,
      role: user?.role,
      message,
      consultationId,
    });

    // Let admins know straight away on their phones
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'A user';
    const admins = await this.userModel
      .find({ role: 'admin', fcmToken: { $nin: [null, ''] } })
      .select('fcmToken')
      .lean();
    await Promise.all(
      admins.map((a: any) =>
        this.notificationService.sendToDevice(a.fcmToken, 'New alert', `${name}: ${message}`, {
          type: 'admin_alert',
          alertId: String(alert._id),
        }),
      ),
    );

    return { success: true, alertId: alert._id };
  }

  async getAlerts(status?: string, page = 1, limit = 20): Promise<any> {
    const filter: any = {};
    if (status && status !== 'all') filter.status = status;

    const [alerts, total] = await Promise.all([
      this.alertModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.alertModel.countDocuments(filter),
    ]);

    const userIds = [...new Set(alerts.map((a) => a.userId))];
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('firstName lastName username role phoneNumber')
      .lean();
    const userMap = Object.fromEntries(users.map((u: any) => [String(u._id), u]));

    return {
      alerts: alerts.map((a) => ({ ...a, user: userMap[a.userId] ?? null })),
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    };
  }

  async resolveAlert(alertId: string) {
    const alert = await this.alertModel
      .findByIdAndUpdate(alertId, { status: 'resolved', resolvedAt: new Date() }, { new: true })
      .lean();
    if (!alert) throw new NotFoundException('Alert not found.');
    return alert;
  }

  // ── Payouts (PRD: Credit Me → admin pays → provider presses OK) ──────────
  async getPayouts(status?: string, page = 1, limit = 20): Promise<any> {
    const filter: any = {};
    if (status && status !== 'all') filter.status = status;
    const [payouts, total, pendingTotal] = await Promise.all([
      this.payoutModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.payoutModel.countDocuments(filter),
      this.payoutModel.aggregate([
        { $match: { status: PayoutStatus.PENDING } },
        { $group: { _id: null, amount: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
    ]);
    const users = await this.userModel
      .find({ _id: { $in: [...new Set(payouts.map((p) => p.userId))] } as any })
      .select('firstName lastName username role pharmacyName medicalLabName hospitalName phoneNumber')
      .lean();
    const userMap = Object.fromEntries(users.map((u: any) => [String(u._id), u]));
    return {
      payouts: payouts.map((p) => ({ ...p, user: userMap[p.userId] ?? null })),
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      pending: { amount: pendingTotal[0]?.amount ?? 0, count: pendingTotal[0]?.count ?? 0 },
    };
  }

  async markPayoutPaid(payoutId: string) {
    const payout = await this.payoutModel.findOneAndUpdate(
      { _id: payoutId, status: PayoutStatus.PENDING },
      { status: PayoutStatus.PAID, paidAt: new Date() },
      { new: true },
    );
    if (!payout) throw new BadRequestException('Only a pending payout can be marked paid.');

    const user: any = await this.userModel.findById(payout.userId).select('fcmToken').lean();
    if (user?.fcmToken) {
      await this.notificationService.sendToDevice(
        user.fcmToken,
        'Payout paid',
        `PC ${payout.amount.toLocaleString()} has been paid to your bank. Open Credit Me and tap OK to confirm.`,
        { type: 'payout_paid', payoutId: String(payout._id) },
      );
    }
    return payout;
  }

  async rejectPayout(payoutId: string, note?: string) {
    const payout = await this.payoutModel.findOneAndUpdate(
      { _id: payoutId, status: PayoutStatus.PENDING },
      { status: PayoutStatus.REJECTED, note: note?.trim() || 'Rejected by admin' },
      { new: true },
    );
    if (!payout) throw new BadRequestException('Only a pending payout can be rejected.');

    // The amount was taken from the wallet when requested — give it back
    await this.walletModel.updateOne(
      { userId: payout.userId },
      {
        $inc: { balance: payout.amount },
        $push: {
          transactions: {
            amount: payout.amount,
            type: TransactionType.REFUND,
            description: `Payout of PC ${payout.amount} rejected: ${payout.note}`,
            timestamp: new Date(),
          },
        },
      },
    );
    await this.userModel.updateOne({ _id: payout.userId as any }, { payoutPending: false });
    return payout;
  }

  // ── Push notification to every user of a role ─────────────────────────────
  async notifyRole(role: string, title: string, body: string) {
    const filter: any = { fcmToken: { $nin: [null, ''] } };
    if (role && role !== 'all') filter.role = role;

    const recipients = await this.userModel.find(filter).select('fcmToken').lean();
    await Promise.all(
      recipients.map((u: any) =>
        this.notificationService.sendToDevice(u.fcmToken, title, body, { type: 'admin_broadcast' }),
      ),
    );
    return { success: true, devices: recipients.length };
  }

  async getStats() {
    const [
      totalUsers,
      clients,
      doctors,
      pharmacies,
      medLabs,
      emergencyProviders,
      realEstate,
      totalConsultations,
      completedConsultations,
      pendingConsultations,
      activeLoans,
      pendingLoans,
      totalRevenue,
      emergencies,
    ] = await Promise.all([
      this.userModel.countDocuments(),
      this.userModel.countDocuments({ role: 'client' }),
      this.userModel.countDocuments({ role: 'medical_practitioner' }),
      this.userModel.countDocuments({ role: 'pharmacy_services' }),
      this.userModel.countDocuments({ role: 'medical_lab_services' }),
      this.userModel.countDocuments({ role: 'emergency_services' }),
      this.userModel.countDocuments({ role: 'real_estate_services' }),
      this.consultationModel.countDocuments(),
      this.consultationModel.countDocuments({ status: 'completed' }),
      this.consultationModel.countDocuments({ status: 'pending' }),
      this.loanModel.countDocuments({ status: 'approved' }),
      this.loanModel.countDocuments({ status: 'pending' }),
      this.consultationModel.aggregate([
        { $match: { status: 'completed', amount: { $exists: true } } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      this.emergencyModel.countDocuments(),
    ]);

    const gross = totalRevenue[0]?.total ?? 0;

    return {
      totalUsers,
      byRole: { clients, doctors, pharmacies, medLabs, emergencyProviders, realEstate },
      consultations: { total: totalConsultations, completed: completedConsultations, pending: pendingConsultations },
      loans: { active: activeLoans, pending: pendingLoans },
      grossRevenue: gross,
      platformRevenue: Math.floor(gross * 0.5),
      emergencies,
    };
  }

  async getUsers(role?: string, page = 1, limit = 20, search?: string) {
    const filter: any = {};
    if (role && role !== 'all') filter.role = role;
    if (search) {
      filter.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
      ];
    }

    const [users, total] = await Promise.all([
      this.userModel
        .find(filter)
        .select('-password')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.userModel.countDocuments(filter),
    ]);

    return { users, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async updateUserStatus(userId: string, status: string) {
    return this.userModel
      .findByIdAndUpdate(userId, { status }, { new: true })
      .select('-password')
      .lean();
  }

  async getAllConsultations(page = 1, limit = 20): Promise<any> {
    const [consultations, total] = await Promise.all([
      this.consultationModel
        .find()
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.consultationModel.countDocuments(),
    ]);

    const userIds = [
      ...new Set([
        ...consultations.map((c) => c.userId),
        ...consultations.map((c) => c.practitionerId).filter(Boolean),
      ]),
    ];

    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('firstName lastName role email')
      .lean();

    const userMap = Object.fromEntries(users.map((u) => [String(u._id), u]));

    const enriched = consultations.map((c) => ({
      ...c,
      patient: userMap[c.userId] ?? null,
      practitioner: c.practitionerId ? (userMap[c.practitionerId] ?? null) : null,
    }));

    return { consultations: enriched, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async getAllLoans(page = 1, limit = 20): Promise<any> {
    const [loans, total] = await Promise.all([
      this.loanModel
        .find()
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.loanModel.countDocuments(),
    ]);

    const userIds = [...new Set(loans.map((l) => l.userId))];
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('firstName lastName email')
      .lean();
    const userMap = Object.fromEntries(users.map((u) => [String(u._id), u]));

    return {
      loans: loans.map((l) => ({ ...l, user: userMap[l.userId] ?? null })),
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    };
  }

  async getWalletOverview(): Promise<any> {
    const [result, topWallets] = await Promise.all([
      this.walletModel.aggregate([
        {
          $group: {
            _id: null,
            totalBalance: { $sum: '$balance' },
            totalLoans: { $sum: '$loanBalance' },
            totalReserved: { $sum: '$reserved' },
            count: { $sum: 1 },
          },
        },
      ]),
      this.walletModel
        .find({ balance: { $gt: 0 } })
        .sort({ balance: -1 })
        .limit(10)
        .lean(),
    ]);

    const userIds = topWallets.map((w) => w.userId);
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('firstName lastName email role')
      .lean();
    const userMap = Object.fromEntries(users.map((u) => [String(u._id), u]));

    return {
      summary: result[0] ?? { totalBalance: 0, totalLoans: 0, totalReserved: 0, count: 0 },
      topWallets: topWallets.map((w) => ({ ...w, user: userMap[w.userId] ?? null })),
    };
  }

  async getEmergencies(page = 1, limit = 20): Promise<any> {
    const [items, total] = await Promise.all([
      this.emergencyModel
        .find()
        .sort({ _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.emergencyModel.countDocuments(),
    ]);

    const userIds = [...new Set([...items.map((i) => i.caller), ...items.map((i) => i.facility)])];
    const users = await this.userModel
      .find({ _id: { $in: userIds } })
      .select('firstName lastName email hospitalName')
      .lean();
    const userMap = Object.fromEntries(users.map((u) => [String(u._id), u]));

    return {
      emergencies: items.map((i) => ({
        ...i,
        callerUser: userMap[i.caller] ?? null,
        facilityUser: userMap[i.facility] ?? null,
      })),
      total,
    };
  }
}
