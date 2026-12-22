import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { User, UserDocument } from '../user/Schema/user.schema';
import { UserStatus } from '../user/enum/user.enum';
import { Wallet, WalletDocument } from '../wallet/schema/wallet.schema';
import { Payout, PayoutDocument, PayoutStatus } from '../wallet/schema/payout.schema';
import {
  AccountDeletionRequest,
  AccountDeletionRequestDocument,
  DeletionRequestStatus,
} from './schema/deletion-request.schema';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class AccountDeletionService {
  constructor(
    @InjectModel(AccountDeletionRequest.name)
    private readonly requestModel: Model<AccountDeletionRequestDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Wallet.name) private readonly walletModel: Model<WalletDocument>,
    @InjectModel(Payout.name) private readonly payoutModel: Model<PayoutDocument>,
  ) {}

  /** Signed-in user asks to delete their account: logged and locked at once. */
  async requestFromApp(userId: string, reason?: string) {
    const user: any = await this.userModel.findById(userId).lean();
    if (!user || user.status === UserStatus.DELETED) throw new NotFoundException('Account not found');

    const existing = await this.requestModel.findOne({
      userIds: userId,
      status: DeletionRequestStatus.PENDING,
    });
    if (!existing) {
      await this.requestModel.create({
        source: 'app',
        email: user.email,
        phoneNumber: user.phoneNumber,
        reason: reason?.trim() || undefined,
        userIds: [userId],
      });
    }
    // Locked: can't sign in, hidden from patients, not reachable for calls
    await this.userModel.updateOne(
      { _id: userId },
      { $set: { status: UserStatus.DELETION_PENDING, isOnline: false }, $unset: { fcmToken: 1 } },
    );
    return {
      message:
        'Your account is locked and will be deleted within 30 days. Contact info@conzotplus.click to cancel.',
    };
  }

  /**
   * Public web form. Anyone can type any email, so this never locks or reveals
   * an account; admin confirms with the owner first. Always answers the same way.
   */
  async requestFromWeb(input: { email: string; phoneNumber?: string; reason?: string }) {
    const email = input.email.trim().toLowerCase();
    const already = await this.requestModel.exists({ email, status: DeletionRequestStatus.PENDING });
    if (!already) {
      const users = await this.userModel
        .find({ email: { $regex: new RegExp(`^${escapeRegex(email)}$`, 'i') } })
        .select('_id')
        .lean();
      await this.requestModel.create({
        source: 'web',
        email,
        phoneNumber: input.phoneNumber?.trim() || undefined,
        reason: input.reason?.trim() || undefined,
        userIds: users.map((u: any) => String(u._id)),
      });
    }
    return { received: true };
  }

  async list(status = 'pending', page = 1, limit = 20) {
    const filter = status === 'all' ? {} : { status };
    const [items, total] = await Promise.all([
      this.requestModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.requestModel.countDocuments(filter),
    ]);

    // What admin must settle before deleting: wallet balance, loans, open payouts
    const ids = [...new Set(items.flatMap((r: any) => r.userIds))];
    const [users, wallets, payouts] = await Promise.all([
      this.userModel.find({ _id: { $in: ids } }).select('firstName lastName username role status').lean(),
      this.walletModel.find({ userId: { $in: ids } }).select('userId balance loanBalance').lean(),
      this.payoutModel
        .find({ userId: { $in: ids }, status: { $in: [PayoutStatus.PENDING, PayoutStatus.PAID] } })
        .select('userId amount status')
        .lean(),
    ]);
    const accounts = (r: any) =>
      r.userIds.map((id: string) => {
        const u: any = users.find((x: any) => String(x._id) === id);
        const w: any = wallets.find((x: any) => String(x.userId) === id);
        return {
          userId: id,
          name: u ? [u.firstName, u.lastName].filter(Boolean).join(' ') : null,
          username: u?.username ?? null,
          role: u?.role ?? null,
          status: u?.status ?? null,
          walletBalance: w?.balance ?? 0,
          loanBalance: w?.loanBalance ?? 0,
          openPayout: payouts.some((p: any) => String(p.userId) === id),
        };
      });

    return {
      requests: items.map((r: any) => ({ ...r, accounts: accounts(r) })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  /**
   * Removes the personal data of every account on the request. Consultation,
   * prescription and wallet records stay (medical and financial records the
   * law requires us to keep) but no longer identify the person.
   */
  async complete(requestId: string, adminId?: string, note?: string) {
    const request = await this.requestModel.findOne({ _id: requestId, status: DeletionRequestStatus.PENDING });
    if (!request) throw new BadRequestException('Only a pending request can be completed');

    const ids = request.userIds;
    const [loans, payouts] = await Promise.all([
      this.walletModel.countDocuments({ userId: { $in: ids }, loanBalance: { $gt: 0 } }),
      this.payoutModel.countDocuments({
        userId: { $in: ids },
        status: { $in: [PayoutStatus.PENDING, PayoutStatus.PAID] },
      }),
    ]);
    if (loans) throw new BadRequestException('The account still owes a loan. Settle it before deleting.');
    if (payouts) throw new BadRequestException('The account has an open payout. Finish it before deleting.');

    for (const id of ids) await this.anonymise(id);

    request.status = DeletionRequestStatus.COMPLETED;
    request.completedAt = new Date();
    request.handledBy = adminId;
    if (note) request.note = note;
    // The request itself stops holding contact details too
    request.email = `deleted-${request._id}@deleted.invalid`;
    request.phoneNumber = undefined;
    await request.save();
    return request.toObject();
  }

  /** E.g. the person couldn't be confirmed as the owner, or asked to cancel. Unlocks the account. */
  async reject(requestId: string, adminId?: string, note?: string) {
    const request = await this.requestModel.findOneAndUpdate(
      { _id: requestId, status: DeletionRequestStatus.PENDING },
      { status: DeletionRequestStatus.REJECTED, note, handledBy: adminId },
      { new: true },
    );
    if (!request) throw new BadRequestException('Only a pending request can be rejected');
    await this.userModel.updateMany(
      { _id: { $in: request.userIds }, status: UserStatus.DELETION_PENDING },
      { $set: { status: UserStatus.ACTIVE } },
    );
    return request.toObject();
  }

  private async anonymise(userId: string) {
    const unusablePassword = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    await this.userModel.updateOne(
      { _id: userId },
      {
        $set: {
          status: UserStatus.DELETED,
          firstName: 'Deleted',
          lastName: 'User',
          otherName: '',
          email: `deleted-${userId}@deleted.invalid`,
          username: `deleted-${userId}`,
          password: unusablePassword,
          phoneNumber: '',
          alternatePhoneNumber: '',
          dateOfBirth: '',
          gender: '',
          maritalStatus: '',
          profilePicture: '',
          logo: '',
          hospitalName: '',
          pharmacyName: '',
          medicalLabName: '',
          officerInCharge: '',
          ward: '',
          localGovernmentArea: '',
          bankDetails: [],
          isOnline: false,
          isVerified: false,
          twoFactorEnabled: false,
        },
        $unset: {
          googleId: 1,
          fcmToken: 1,
          degreeCertificate: 1,
          currentPracticeLicense: 1,
          referralCode: 1,
          latitude: 1,
          longitude: 1,
        },
      },
    );
  }
}
