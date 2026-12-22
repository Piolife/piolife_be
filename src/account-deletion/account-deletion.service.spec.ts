import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AccountDeletionService } from './account-deletion.service';
import { AccountDeletionRequest } from './schema/deletion-request.schema';
import { User } from '../user/Schema/user.schema';
import { Wallet } from '../wallet/schema/wallet.schema';
import { Payout } from '../wallet/schema/payout.schema';
import { UserStatus, BLOCKED_STATUSES, blockedStatusMessage } from '../user/enum/user.enum';
import { deleteAccountPage, privacyPolicyPage } from './public-pages';

const lean = (v: any) => ({ lean: () => Promise.resolve(v), select: () => ({ lean: () => Promise.resolve(v) }) });

describe('AccountDeletionService', () => {
  const requestModel: any = {
    findOne: jest.fn(),
    exists: jest.fn(),
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const userModel: any = { findById: jest.fn(), find: jest.fn(), updateOne: jest.fn(), updateMany: jest.fn() };
  const walletModel: any = { countDocuments: jest.fn() };
  const payoutModel: any = { countDocuments: jest.fn() };
  let service: AccountDeletionService;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      providers: [
        AccountDeletionService,
        { provide: getModelToken(AccountDeletionRequest.name), useValue: requestModel },
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(Wallet.name), useValue: walletModel },
        { provide: getModelToken(Payout.name), useValue: payoutModel },
      ],
    }).compile();
    service = mod.get(AccountDeletionService);
  });
  afterEach(() => jest.clearAllMocks());

  describe('from the app (signed in)', () => {
    it('logs the request and locks the account at once', async () => {
      userModel.findById.mockReturnValue(lean({ _id: 'u1', email: 'ada@x.com', phoneNumber: '0803', status: 'active' }));
      requestModel.findOne.mockResolvedValue(null);

      await service.requestFromApp('u1', '  moving abroad ');

      expect(requestModel.create).toHaveBeenCalledWith({
        source: 'app', email: 'ada@x.com', phoneNumber: '0803', reason: 'moving abroad', userIds: ['u1'],
      });
      expect(userModel.updateOne).toHaveBeenCalledWith(
        { _id: 'u1' },
        { $set: { status: UserStatus.DELETION_PENDING, isOnline: false }, $unset: { fcmToken: 1 } },
      );
    });

    it('asking twice does not create a second request', async () => {
      userModel.findById.mockReturnValue(lean({ _id: 'u1', email: 'ada@x.com', status: 'deletion_pending' }));
      requestModel.findOne.mockResolvedValue({ _id: 'r1' });
      await service.requestFromApp('u1');
      expect(requestModel.create).not.toHaveBeenCalled();
    });

    it('an already deleted account is not found', async () => {
      userModel.findById.mockReturnValue(lean({ _id: 'u1', status: 'deleted' }));
      await expect(service.requestFromApp('u1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('from the web form (not signed in)', () => {
    it('records the accounts with that email but never locks them', async () => {
      requestModel.exists.mockResolvedValue(null);
      userModel.find.mockReturnValue(lean([{ _id: 'u1' }, { _id: 'u2' }]));

      const r = await service.requestFromWeb({ email: ' Ada@X.com ', phoneNumber: '', reason: '' });

      expect(requestModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ source: 'web', email: 'ada@x.com', userIds: ['u1', 'u2'] }),
      );
      expect(userModel.updateOne).not.toHaveBeenCalled();
      expect(r).toEqual({ received: true });
    });

    it('answers the same whether or not the email has an account', async () => {
      requestModel.exists.mockResolvedValue(null);
      userModel.find.mockReturnValue(lean([]));
      expect(await service.requestFromWeb({ email: 'nobody@x.com' })).toEqual({ received: true });
    });

    it('treats the email as text, not a pattern', async () => {
      requestModel.exists.mockResolvedValue(null);
      userModel.find.mockReturnValue(lean([]));
      await service.requestFromWeb({ email: '.*@x.com' });
      const re: RegExp = userModel.find.mock.calls[0][0].email.$regex;
      expect(re.test('anyone@x.com')).toBe(false);
      expect(re.test('.*@x.com')).toBe(true);
    });
  });

  describe('admin completes a request', () => {
    const pending = () => ({
      _id: 'r1', userIds: ['u1'], status: 'pending', email: 'ada@x.com', phoneNumber: '0803',
      save: jest.fn().mockResolvedValue(undefined), toObject() { return this; },
    });

    it('refuses while a loan is owed', async () => {
      requestModel.findOne.mockResolvedValue(pending());
      walletModel.countDocuments.mockResolvedValue(1);
      payoutModel.countDocuments.mockResolvedValue(0);
      await expect(service.complete('r1')).rejects.toThrow('loan');
      expect(userModel.updateOne).not.toHaveBeenCalled();
    });

    it('refuses while a payout is open', async () => {
      requestModel.findOne.mockResolvedValue(pending());
      walletModel.countDocuments.mockResolvedValue(0);
      payoutModel.countDocuments.mockResolvedValue(1);
      await expect(service.complete('r1')).rejects.toThrow('payout');
    });

    it('removes personal data and keeps no contact details on the request', async () => {
      const req = pending();
      requestModel.findOne.mockResolvedValue(req);
      walletModel.countDocuments.mockResolvedValue(0);
      payoutModel.countDocuments.mockResolvedValue(0);

      await service.complete('r1', 'admin-1', 'Confirmed by email reply');

      const [filter, update] = userModel.updateOne.mock.calls[0];
      expect(filter).toEqual({ _id: 'u1' });
      expect(update.$set).toEqual(expect.objectContaining({
        status: UserStatus.DELETED, firstName: 'Deleted', lastName: 'User', email: 'deleted-u1@deleted.invalid',
        username: 'deleted-u1', phoneNumber: '', dateOfBirth: '', bankDetails: [], profilePicture: '',
      }));
      expect(update.$set.password).toMatch(/^\$2[aby]\$/); // a random, unusable hash
      expect(update.$unset).toEqual(expect.objectContaining({ googleId: 1, fcmToken: 1, degreeCertificate: 1, latitude: 1 }));
      expect(req).toEqual(expect.objectContaining({
        status: 'completed', handledBy: 'admin-1', email: 'deleted-r1@deleted.invalid', phoneNumber: undefined,
      }));
    });

    it('only a pending request can be completed', async () => {
      requestModel.findOne.mockResolvedValue(null);
      await expect(service.complete('r1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('rejecting unlocks a locked account', async () => {
    requestModel.findOneAndUpdate.mockResolvedValue({ userIds: ['u1'], toObject: () => ({}) });
    await service.reject('r1', 'admin-1', 'Asked to cancel');
    expect(userModel.updateMany).toHaveBeenCalledWith(
      { _id: { $in: ['u1'] }, status: UserStatus.DELETION_PENDING },
      { $set: { status: UserStatus.ACTIVE } },
    );
  });
});

describe('account status rules', () => {
  it('banned, deleting and deleted accounts are blocked; active ones are not', () => {
    expect(BLOCKED_STATUSES).toEqual(['banned', 'deletion_pending', 'deleted']);
    expect(blockedStatusMessage('active')).toBeNull();
    expect(blockedStatusMessage(undefined)).toBeNull();
    expect(blockedStatusMessage('banned')).toMatch(/suspended/);
    expect(blockedStatusMessage('deletion_pending')).toMatch(/being deleted/);
  });
});

describe('public pages', () => {
  it('the deletion page names the app and developer, the steps, and what is kept', () => {
    const html = deleteAccountPage();
    expect(html).toContain('CONZOT+');
    expect(html).toContain('Piolife');
    expect(html).toContain('Settings');
    expect(html).toContain('What is kept');
    expect(html).toContain('action="/delete-account"');
    expect(html).not.toContain('<script');
  });

  it('escapes what the visitor typed when re-showing the form', () => {
    const html = deleteAccountPage({ error: 'x', values: { email: '"><script>alert(1)</script>' } });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('the privacy policy gives the contact email and links to deletion', () => {
    const html = privacyPolicyPage();
    expect(html).toContain('info@conzotplus.click');
    expect(html).toContain('href="/delete-account"');
    expect(html).not.toContain('<script');
  });
});
