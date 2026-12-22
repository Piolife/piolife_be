import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ValidationPipe } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { AppSettings, DEFAULT_SETTINGS } from './schema/app-settings.schema';
import { UpdateSettingsDto } from './dto/update-settings.dto';

describe('SettingsService', () => {
  const model = { findOne: jest.fn(), updateOne: jest.fn().mockResolvedValue(undefined) };
  let service: SettingsService;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      providers: [SettingsService, { provide: getModelToken(AppSettings.name), useValue: model }],
    }).compile();
    service = mod.get(SettingsService);
  });
  afterEach(() => jest.clearAllMocks());

  it('uses the default referral bonus (10) until admin sets one', async () => {
    model.findOne.mockReturnValue({ lean: () => Promise.resolve(null) });
    expect((await service.get()).referralBonus).toBe(DEFAULT_SETTINGS.referralBonus);
    expect(DEFAULT_SETTINGS.referralBonus).toBe(10);
  });

  it('returns the bonus admin set', async () => {
    model.findOne.mockReturnValue({ lean: () => Promise.resolve({ referralBonus: 500 }) });
    expect((await service.get()).referralBonus).toBe(500);
  });

  it('saves a new bonus on the single settings record, noting which admin changed it', async () => {
    model.findOne.mockReturnValue({ lean: () => Promise.resolve({ referralBonus: 75 }) });
    const result = await service.update({ referralBonus: 75 }, 'admin-1');
    expect(model.updateOne).toHaveBeenCalledWith(
      { key: 'global' },
      { $set: { referralBonus: 75, updatedBy: 'admin-1' } },
      { upsert: true },
    );
    expect(result.referralBonus).toBe(75);
  });

  describe('validation (as the API applies it)', () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const check = (body: any) =>
      pipe.transform(body, { type: 'body', metatype: UpdateSettingsDto });

    it.each([[-1], [1.5], ['10'], [2_000_000]])('rejects %p', async (v) => {
      await expect(check({ referralBonus: v })).rejects.toBeDefined();
    });
    it('rejects unknown fields', async () => {
      await expect(check({ referralBonus: 10, welcomeBonus: 5 })).rejects.toBeDefined();
    });
    it.each([[0], [10], [1000]])('accepts %p', async (v) => {
      await expect(check({ referralBonus: v })).resolves.toEqual(expect.objectContaining({ referralBonus: v }));
    });
  });
});
