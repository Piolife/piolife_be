/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable prettier/prettier */
/**
 * wallet.controller.ts — PATCHED
 *
 * FIXES vs original:
 * 1. Added POST :userId/deduct — used by frontend for ALL wallet payments
 *    (consultations, pharmacy, lab, emergency, estate, subscription)
 * 2. Added POST :userId/withdraw — providers use "Credit Me" / payout request
 * 3. Hardcoded Paystack secret in verifyPaystackSignature → moved to env var
 * 4. VERIFY_PAYMENT env var hardcoded as paystack URL → fixed
 * 5. Added GET :userId/transactions alias (frontend calls both paths)
 */
import {
  Controller,
  Post,
  Body,
  Param,
  BadRequestException,
  ForbiddenException,
  Get,
  NotFoundException,
  Headers,
  HttpCode,
  HttpStatus,
  Req,
  UseGuards,
} from '@nestjs/common';
import { WalletService } from './wallet.service';
import axios from 'axios';
import { TransactionType, Wallet, WalletDocument } from './schema/wallet.schema';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as dotenv from 'dotenv';
import {
  ApiBody,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { User, UserDocument } from 'src/user/Schema/user.schema';
import { Consultations, ConsultationsDocument } from 'src/sessions/schema/consultations.schema';
import { Payout, PayoutDocument, PayoutStatus } from './schema/payout.schema';
import * as crypto from 'crypto';

dotenv.config();

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY as string;
if (!PAYSTACK_SECRET_KEY) {
  throw new Error('PAYSTACK_SECRET_KEY is not set in environment variables');
}

// Prices per the PRD (PioCoins). days = how long the plan lasts.
const SUBSCRIPTION_PLANS: Record<string, { cost: number; days: number; label: string }> = {
  vip: { cost: 100000, days: 365, label: 'VIP' },
  vvip: { cost: 300000, days: 365, label: 'VVIP' },
  health_insurance: { cost: 50000, days: 30, label: 'Health Insurance' },
};

@ApiTags('Wallet')
@Controller('wallet')
export class WalletController {
  private usedReferences: Set<string> = new Set();

  constructor(
    private readonly walletService: WalletService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Wallet.name) private readonly walletModel: Model<WalletDocument>,
    @InjectModel(Consultations.name) private readonly consultationModel: Model<ConsultationsDocument>,
    @InjectModel(Payout.name) private readonly payoutModel: Model<PayoutDocument>,
  ) {}

  @ApiExcludeEndpoint()
  @Post(':userId/create')
  async createWallet(@Param('userId') userId: string): Promise<Wallet> {
    return this.walletService.createWallet(userId);
  }

  // ── Balance ───────────────────────────────────────────────────────────────
  @Get(':userId/balance')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get user wallet balance' })
  @ApiParam({ name: 'userId', required: true })
  async getWalletBalance(
    @Param('userId') userId: string,
    @Req() req: any,
  ): Promise<{ balance: number; loanBalance: number }> {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    return this.walletService.getWalletBalance(userId);
  }

  // ── Transactions (two URL patterns — frontend uses both) ──────────────────
  @Get('transactions/:userId')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Get transaction history for a user' })
  async getTransactions(@Param('userId') userId: string, @Req() req: any) {
    if (!userId) throw new NotFoundException('User ID is required');
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    return this.walletService.getTransactionHistorys(userId);
  }

  @Get(':userId/transactions')
  @UseGuards(JwtAuthGuard)
  async getTransactionsAlt(@Param('userId') userId: string, @Req() req: any) {
    if (!userId) throw new NotFoundException('User ID is required');
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    return this.walletService.getTransactionHistorys(userId);
  }

  // ── Deposit (Paystack reference) ──────────────────────────────────────────
  @Post(':userId/deposit')
  @UseGuards(JwtAuthGuard)
  async deposit(
    @Param('userId') userId: string,
    @Body('reference') reference: string,
    @Req() req: any,
  ): Promise<{ success: boolean; message: string; deposit: any }> {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    const user = await this.userModel.findById(userId);
    if (!user) throw new NotFoundException('User not found.');

    const { isPaymentValid, amount, status } =
      await this.validatePayment(reference);
    if (!isPaymentValid) {
      throw new BadRequestException(
        'Invalid payment. Amount mismatch, invalid reference, or reference already used.',
      );
    }
    this.usedReferences.add(reference);
    if (amount === undefined || status === undefined) {
      throw new BadRequestException('Invalid payment amount or status.');
    }
    return this.walletService.deposit(userId, amount, reference, status);
  }

  // ── Reserve / Release / Capture (consultation hold flow) ─────────────────
  @Post(':userId/reserve')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Hold funds for a pending consultation' })
  async reserveForConsultation(
    @Param('userId') userId: string,
    @Body() body: { amount: number; consultationId: string },
    @Req() req: any,
  ) {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    if (!body.consultationId) throw new BadRequestException('consultationId is required.');

    // Hold the price the server set for this consultation — never an amount
    // chosen by the app, so a patient cannot underpay the doctor.
    const consultation = await this.consultationModel.findById(body.consultationId).lean();
    if (!consultation || consultation.userId?.toString() !== userId) {
      throw new NotFoundException('Consultation not found.');
    }
    if (consultation.status === 'completed') {
      throw new BadRequestException('This consultation is already completed.');
    }
    const amount = consultation.amount ?? 0;
    if (amount <= 0) throw new BadRequestException('This consultation has no price.');
    await this.walletService.reserve(userId, amount, body.consultationId);
    const balance = await this.walletService.getWalletBalance(userId);
    return { success: true, ...balance };
  }

  @Post(':userId/release')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Release a held consultation fee (cancelled call)' })
  async releaseReservation(
    @Param('userId') userId: string,
    @Body() body: { consultationId: string },
    @Req() req: any,
  ) {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    if (!body.consultationId) throw new BadRequestException('consultationId is required.');
    await this.walletService.release(userId, body.consultationId);
    const balance = await this.walletService.getWalletBalance(userId);
    return { success: true, ...balance };
  }

  // ── NEW: Deduct — used by frontend for every in-app payment ───────────────
  @Post(':userId/deduct')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Deduct amount from user wallet (in-app payment)' })
  @ApiParam({ name: 'userId', required: true })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['amount'],
      properties: {
        amount: { type: 'number', example: 1500 },
        description: { type: 'string', example: 'Consultation payment' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Deduction successful' })
  async deductFromWallet(
    @Param('userId') userId: string,
    @Body() body: { amount: number; description?: string },
    @Req() req: any,
  ) {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    if (!body.amount || body.amount <= 0) {
      throw new BadRequestException('Amount must be greater than zero.');
    }
    const { balance } = await this.walletService.getWalletBalance(userId);
    if (balance < body.amount) {
      throw new BadRequestException(
        `Insufficient balance. Available: ₦${balance}, Required: ₦${body.amount}`,
      );
    }
    await this.walletService.debit(
      userId,
      body.amount,
      body.description ?? 'Wallet deduction',
    );
    const updated = await this.walletService.getWalletBalance(userId);
    return {
      success: true,
      message: 'Deduction successful',
      newBalance: updated.balance,
    };
  }

  // ── NEW: Withdraw / Credit Me — providers request payout ─────────────────
  @Post(':userId/withdraw')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Request a payout (Credit Me) — admin processes' })
  @ApiParam({ name: 'userId', required: true })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['amount'],
      properties: { amount: { type: 'number', example: 5000 } },
    },
  })
  async requestWithdrawal(
    @Param('userId') userId: string,
    @Body() body: { amount: number },
    @Req() req: any,
  ) {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    if (!body.amount || body.amount <= 0) {
      throw new BadRequestException('Amount must be greater than zero.');
    }
    const user = await this.userModel.findById(userId);
    if (!user) throw new NotFoundException('User not found.');

    // PRD: Credit Me is frozen until the previous payout is paid and confirmed (OK)
    const open = await this.payoutModel.exists({
      userId,
      status: { $in: [PayoutStatus.PENDING, PayoutStatus.PAID] },
    });
    if (open) {
      throw new BadRequestException(
        'You already have a payout in progress. Confirm it with OK once it is paid, then request the next one.',
      );
    }

    // Take the amount out of the balance now, so the same earnings cannot be
    // requested twice. Atomic: fails if the balance does not cover it.
    const wallet = await this.walletModel.findOneAndUpdate(
      { userId, balance: { $gte: body.amount } },
      {
        $inc: { balance: -body.amount },
        $push: {
          transactions: {
            amount: body.amount,
            type: 'withdrawal',
            description: `Payout request PC ${body.amount} — pending admin approval`,
            timestamp: new Date(),
            status: 'pending',
          },
        },
      },
      { new: true },
    );
    if (!wallet) {
      throw new BadRequestException('Payout is more than your available balance.');
    }

    const bank: any = Array.isArray(user.bankDetails) ? user.bankDetails[0] : user.bankDetails;
    const payout = await this.payoutModel.create({
      userId,
      role: user.role,
      amount: body.amount,
      status: PayoutStatus.PENDING,
      bankDetails: bank
        ? { bankName: bank.bankName, accountName: bank.accountName, accountNumber: bank.accountNumber }
        : undefined,
    });
    await this.userModel.updateOne({ _id: userId as any }, { payoutPending: true });

    return {
      success: true,
      message: 'Payout request submitted. Admin will process within 24 hours.',
      amount: body.amount,
      payoutId: payout._id,
      bankDetails: user.bankDetails ?? null,
    };
  }

  // ── Payout statement and OK (PRD: Credit Me → paid → OK) ─────────────────
  @Get(':userId/payouts')
  @UseGuards(JwtAuthGuard)
  async getPayouts(@Param('userId') userId: string, @Req() req: any) {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    return this.payoutModel.find({ userId }).sort({ createdAt: -1 }).lean();
  }

  @Post(':userId/payouts/:payoutId/confirm')
  @UseGuards(JwtAuthGuard)
  async confirmPayout(
    @Param('userId') userId: string,
    @Param('payoutId') payoutId: string,
    @Req() req: any,
  ) {
    if (req.user?.userId?.toString() !== userId) throw new ForbiddenException('Access denied.');
    const payout = await this.payoutModel.findOneAndUpdate(
      { _id: payoutId, userId, status: PayoutStatus.PAID },
      { status: PayoutStatus.CONFIRMED, confirmedAt: new Date() },
      { new: true },
    );
    if (!payout) throw new BadRequestException('Only a paid payout can be confirmed.');
    // Available to patients again
    await this.userModel.updateOne({ _id: userId as any }, { payoutPending: false });
    return payout;
  }

  // ── VIP / App-data subscription ──────────────────────────────────────────
  // Called by vipSubscription.tsx and appDataSubscription.tsx
  // tier: 'basic' | 'vip' | 'app_data'
  // Costs: basic = 2000, vip = 5000, app_data = 500 (PioCoins)
  @Post('subscribe')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Subscribe to a VIP, VVIP or health insurance plan' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['tier'],
      properties: {
        tier: { type: 'string', enum: Object.keys(SUBSCRIPTION_PLANS) },
      },
    },
  })
  async subscribe(@Body() body: { tier: string }, @Req() req: any) {
    // Always the logged-in user — a userId in the body is ignored
    const userId = req.user?.userId?.toString();
    const plan = SUBSCRIPTION_PLANS[body.tier];
    if (!plan) {
      throw new BadRequestException(`Invalid subscription tier: ${body.tier}`);
    }

    // Atomic: only succeeds if the balance covers the plan
    const wallet = await this.walletModel.findOneAndUpdate(
      { userId, balance: { $gte: plan.cost } },
      {
        $inc: { balance: -plan.cost },
        $push: {
          transactions: {
            amount: plan.cost,
            type: TransactionType.SUBSCRIPTION,
            description: `${plan.label} subscription`,
            timestamp: new Date(),
          },
        },
      },
      { new: true },
    );
    if (!wallet) {
      const current = await this.walletService.getWalletByUserId(userId);
      throw new BadRequestException(
        `Insufficient balance. Required: PC ${plan.cost}, Available: PC ${current?.balance ?? 0}`,
      );
    }

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + plan.days);
    await this.userModel.updateOne(
      { _id: userId as any },
      { subscriptionTier: body.tier, subscriptionExpiresAt: expiresAt },
    );

    return {
      success: true,
      message: `${plan.label} subscription activated.`,
      tier: body.tier,
      expiresAt,
      newBalance: wallet.balance,
    };
  }

  // ── Paystack webhook ──────────────────────────────────────────────────────
  @Post('verify-deposit')
  @HttpCode(HttpStatus.OK)
  async paystackWebhook(
    @Req() request: Request,
    @Headers('x-paystack-signature') signature: string,
  ): Promise<void> {
    const webhookEvent =
      typeof request.body === 'string'
        ? JSON.parse(request.body)
        : request.body;

    if (!this.verifyPaystackSignature(webhookEvent, signature)) {
      throw new BadRequestException('Invalid webhook signature');
    }

    const { event, data } = webhookEvent;
    const reference = data.reference;
    const status = data.status;
    const amount = data.amount / 100;
    const userId = data.metadata?.cart_id ?? data.metadata?.userId;

    if (event === 'charge.success' && userId) {
      await this.walletService.deposit(userId, amount, reference, status);
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────
  private async validatePayment(
    reference: string,
  ): Promise<{ isPaymentValid: boolean; amount?: number; status?: string }> {
    try {
      if (this.usedReferences.has(reference)) return { isPaymentValid: false };

      const response = await axios.get(
        `https://api.paystack.co/transaction/verify/${reference}`,
        { headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` } },
      );

      const { status, amount } = response.data.data;
      return status === 'success'
        ? { isPaymentValid: true, amount: amount / 100, status }
        : { isPaymentValid: false };
    } catch {
      return { isPaymentValid: false };
    }
  }

  // FIX: was using hardcoded key — now uses env var
  private verifyPaystackSignature(body: any, signature: string): boolean {
    const computed = crypto
      .createHmac('sha512', PAYSTACK_SECRET_KEY)
      .update(JSON.stringify(body))
      .digest('hex');
    return computed === signature;
  }
}
