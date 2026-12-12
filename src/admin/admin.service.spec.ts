// Alerts raised from the app and admin push broadcasts.
import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { AdminService } from './admin.service';
import { AdminAlert } from './schema/admin-alert.schema';
import { User } from '../user/Schema/user.schema';
import { Wallet } from '../wallet/schema/wallet.schema';
import { Consultations } from '../sessions/schema/consultations.schema';
import { Loan } from '../loan/schema/loan.schema';
import { EmergencyStock } from '../emergency/schema/emergency.schema';
import { NotificationService } from '../services/notifications/notification.service';
import { Payout } from '../wallet/schema/payout.schema';
import { BadRequestException } from '@nestjs/common';

// Mongoose query chain stub: .select().lean() / .sort().skip().limit().lean()
const chain = (result: any) => {
  const q: any = {};
  for (const m of ['select', 'sort', 'skip', 'limit']) q[m] = () => q;
  q.lean = () => Promise.resolve(result);
  return q;
};

describe('AdminService – alerts and broadcasts', () => {
  let service: AdminService;

  const userModel: any = { findById: jest.fn(), find: jest.fn(), updateOne: jest.fn().mockResolvedValue(undefined) };
  const alertModel: any = {
    create: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
    findByIdAndUpdate: jest.fn(),
  };
  const notifications = { sendToDevice: jest.fn().mockResolvedValue(undefined) };
  const payoutModel: any = { findOneAndUpdate: jest.fn() };
  const walletModel: any = { updateOne: jest.fn().mockResolvedValue(undefined) };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(Payout.name), useValue: payoutModel },
        { provide: getModelToken(Consultations.name), useValue: {} },
        { provide: getModelToken(Loan.name), useValue: {} },
        { provide: getModelToken(EmergencyStock.name), useValue: {} },
        { provide: getModelToken(AdminAlert.name), useValue: alertModel },
        { provide: NotificationService, useValue: notifications },
      ],
    }).compile();
    service = module.get(AdminService);
  });

  afterEach(() => jest.clearAllMocks());

  describe('createAlert', () => {
    it('stores the alert with the sender and pushes it to every admin device', async () => {
      userModel.findById.mockReturnValue(chain({ firstName: 'Chi', lastName: 'Eze', role: 'medical_practitioner' }));
      alertModel.create.mockResolvedValue({ _id: 'alert-1' });
      userModel.find.mockReturnValue(chain([{ fcmToken: 'admin-a' }, { fcmToken: 'admin-b' }]));

      const result = await service.createAlert('doc-1', 'Patient was abusive', 'cons-9');

      expect(alertModel.create).toHaveBeenCalledWith({
        userId: 'doc-1',
        role: 'medical_practitioner',
        message: 'Patient was abusive',
        consultationId: 'cons-9',
      });
      expect(userModel.find).toHaveBeenCalledWith({ role: 'admin', fcmToken: { $nin: [null, ''] } });
      expect(notifications.sendToDevice).toHaveBeenCalledTimes(2);
      expect(notifications.sendToDevice).toHaveBeenCalledWith(
        'admin-a',
        'New alert',
        'Chi Eze: Patient was abusive',
        { type: 'admin_alert', alertId: 'alert-1' },
      );
      expect(result).toEqual({ success: true, alertId: 'alert-1' });
    });

    it('still saves the alert when no admin has notifications enabled', async () => {
      userModel.findById.mockReturnValue(chain(null));
      alertModel.create.mockResolvedValue({ _id: 'alert-2' });
      userModel.find.mockReturnValue(chain([]));

      const result = await service.createAlert('u-1', 'Help');

      expect(alertModel.create).toHaveBeenCalled();
      expect(notifications.sendToDevice).not.toHaveBeenCalled();
      expect(result.success).toBe(true);
    });
  });

  describe('getAlerts', () => {
    it('filters by status and attaches who raised each alert', async () => {
      alertModel.find.mockReturnValue(chain([{ _id: 'a1', userId: 'doc-1', message: 'x', status: 'open' }]));
      alertModel.countDocuments.mockResolvedValue(1);
      userModel.find.mockReturnValue(chain([{ _id: 'doc-1', firstName: 'Chi' }]));

      const result = await service.getAlerts('open', 1, 20);

      expect(alertModel.find).toHaveBeenCalledWith({ status: 'open' });
      expect(result.alerts[0].user).toEqual({ _id: 'doc-1', firstName: 'Chi' });
      expect(result.total).toBe(1);
    });

    it("lists every status for 'all'", async () => {
      alertModel.find.mockReturnValue(chain([]));
      alertModel.countDocuments.mockResolvedValue(0);
      userModel.find.mockReturnValue(chain([]));

      await service.getAlerts('all');

      expect(alertModel.find).toHaveBeenCalledWith({});
    });
  });

  describe('resolveAlert', () => {
    it('marks the alert resolved', async () => {
      alertModel.findByIdAndUpdate.mockReturnValue(chain({ _id: 'a1', status: 'resolved' }));

      await service.resolveAlert('a1');

      expect(alertModel.findByIdAndUpdate).toHaveBeenCalledWith(
        'a1',
        { status: 'resolved', resolvedAt: expect.any(Date) },
        { new: true },
      );
    });

    it('reports an unknown alert', async () => {
      alertModel.findByIdAndUpdate.mockReturnValue(chain(null));
      await expect(service.resolveAlert('nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('notifyRole', () => {
    it('pushes to every device of the chosen role and reports how many', async () => {
      userModel.find.mockReturnValue(chain([{ fcmToken: 't1' }, { fcmToken: 't2' }, { fcmToken: 't3' }]));

      const result = await service.notifyRole('client', 'Hello', 'New feature');

      expect(userModel.find).toHaveBeenCalledWith({ role: 'client', fcmToken: { $nin: [null, ''] } });
      expect(notifications.sendToDevice).toHaveBeenCalledTimes(3);
      expect(notifications.sendToDevice).toHaveBeenCalledWith('t1', 'Hello', 'New feature', { type: 'admin_broadcast' });
      expect(result).toEqual({ success: true, devices: 3 });
    });

    it("targets every role for 'all'", async () => {
      userModel.find.mockReturnValue(chain([]));
      const result = await service.notifyRole('all', 'Hi', 'Body');
      expect(userModel.find).toHaveBeenCalledWith({ fcmToken: { $nin: [null, ''] } });
      expect(result.devices).toBe(0);
    });
  });

  describe('payouts', () => {
    it('marks a pending payout paid and tells the provider to press OK', async () => {
      payoutModel.findOneAndUpdate.mockResolvedValue({ _id: 'p-1', userId: 'doc-1', amount: 1500, status: 'paid' });
      userModel.findById.mockReturnValue(chain({ fcmToken: 'doc-device' }));

      await service.markPayoutPaid('p-1');

      expect(payoutModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'p-1', status: 'pending' },
        { status: 'paid', paidAt: expect.any(Date) },
        { new: true },
      );
      expect(notifications.sendToDevice).toHaveBeenCalledWith(
        'doc-device',
        'Payout paid',
        expect.stringContaining('tap OK'),
        { type: 'payout_paid', payoutId: 'p-1' },
      );
    });

    it('only a pending payout can be paid or rejected', async () => {
      payoutModel.findOneAndUpdate.mockResolvedValue(null);
      await expect(service.markPayoutPaid('p-1')).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.rejectPayout('p-1', 'x')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejecting refunds the amount and makes the provider available again', async () => {
      payoutModel.findOneAndUpdate.mockResolvedValue({ _id: 'p-2', userId: 'amb-1', amount: 150000, note: 'Wrong account' });

      await service.rejectPayout('p-2', 'Wrong account');

      expect(walletModel.updateOne).toHaveBeenCalledWith(
        { userId: 'amb-1' },
        expect.objectContaining({ $inc: { balance: 150000 } }),
      );
      expect(userModel.updateOne).toHaveBeenCalledWith({ _id: 'amb-1' }, { payoutPending: false });
    });
  });
});
