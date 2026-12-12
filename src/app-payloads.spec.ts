// Contract test: the exact request bodies the mobile app sends must pass the
// global ValidationPipe (main.ts uses whitelist + forbidNonWhitelisted, so any
// extra or wrongly-typed field rejects the whole request with a 400).
// If one of these fails, a screen in the app is broken.
import { ValidationPipe } from '@nestjs/common';
import { CallEmergencyFormData } from './emergency/dto/create-emergency-dto';
import { UpdateUserDto } from './user/dto/update-user.dto';
import { CreateUserDto } from './user/dto/user.dto';
import { CreateLabOrderDto } from './medLab-stock/dto/laborder.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const passes = (metatype: any, value: any) => pipe.transform(value, { type: 'body', metatype });

const credentials = { email: 'ada@example.com', phoneNumber: '08031234567', password: 'secret12' };
const bank = [{ accountNumber: '0123456789', accountName: 'Ada Obi', bankName: 'GTBank' }];

describe('mobile app request bodies', () => {
  it.each([
    ['client', { ...credentials, firstName: 'Ada', lastName: 'Obi', referralCode: '', role: 'client' }],
    ['doctor', { ...credentials, firstName: 'Chi', lastName: 'Eze', role: 'medical_practitioner' }],
    ['pharmacy', { ...credentials, pharmacyName: 'P', officerInCharge: 'O', firstName: 'P', lastName: 'O', role: 'pharmacy_services' }],
    ['medical lab', { ...credentials, medicalLabName: 'L', officerInCharge: 'O', firstName: 'L', lastName: 'O', role: 'medical_lab_services' }],
    ['emergency', {
      ...credentials, longitude: 3.4, latitude: 6.5, hospitalName: 'H', officerInCharge: 'O', logo: '', profilePicture: 'x',
      alternativePhoneNumber: '080', stateOfResidence: 'Lagos', localGovernmentArea: 'Ikeja', role: 'emergency_services', ward: 'W', bankDetails: [],
    }],
  ])('%s signup', async (_role, body) => {
    await expect(passes(CreateUserDto, body)).resolves.toBeDefined();
  });

  it('client profile completion', async () => {
    await expect(passes(UpdateUserDto, {
      profilePicture: 'x', otherName: '', gender: 'female', maritalStatus: 'single', dateOfBirth: '1990-01-01',
      countryOfOrigin: 'Nigeria', stateOfOrigin: 'Lagos', countryOfResidence: 'Nigeria', stateOfResidence: 'Lagos',
    })).resolves.toBeDefined();
  });

  it('doctor profile completion, with the policy agreement as true/false', async () => {
    const result = await passes(UpdateUserDto, {
      profilePicture: 'x', otherName: '', gender: 'male', maritalStatus: 'single', dateOfBirth: '1990-01-01',
      countryOfOrigin: 'Nigeria', stateOfOrigin: 'Enugu', countryOfResidence: 'Nigeria', stateOfResidence: 'Lagos',
      degreeCertificate: 'u', currentPracticeLicense: 'u', specialty: ['iss-1'], languageProficiency: ['English'],
      bankDetails: bank, policyAgreement: true,
    });
    expect(result.policyAgreement).toBe(true);
  });

  it('pharmacy and lab profile completion, including the home service fee', async () => {
    await expect(passes(UpdateUserDto, {
      logo: 'x', profilePicture: 'x', stateOfResidence: 'Lagos', localGovernmentArea: 'Ikeja', ward: 'W',
      latitude: 6.5, longitude: 3.4, alternativePhoneNumber: '080', homeServiceFee: 3000,
      bankDetails: bank, policyAgreement: true,
    })).resolves.toBeDefined();
  });

  it('still accepts the older "yes"/"no" policy agreement', async () => {
    expect((await passes(UpdateUserDto, { policyAgreement: 'yes' })).policyAgreement).toBe(true);
    expect((await passes(UpdateUserDto, { policyAgreement: 'no' })).policyAgreement).toBe(false);
  });

  it('emergency dispatch from the scene (GPS only)', async () => {
    await expect(passes(CallEmergencyFormData, {
      latitude: 6.5, longitude: 3.4, landmark: '', incidentType: '', locationDescription: '',
    })).resolves.toBeDefined();
  });

  it('emergency dispatch from the form', async () => {
    await expect(passes(CallEmergencyFormData, {
      landmark: 'Bus Stop', incidentType: 'Auto Crash', locationDescription: 'Opposite Shoprite, Allen Avenue',
    })).resolves.toBeDefined();
  });

  it('rejects an emergency body carrying a client-chosen price', async () => {
    await expect(passes(CallEmergencyFormData, { latitude: 6.5, longitude: 3.4, cost: 1 })).rejects.toBeDefined();
  });

  it('lab order with home service', async () => {
    await expect(passes(CreateLabOrderDto, {
      testIds: ['t-1'], userId: 'u-1', labId: 'l-1', diagnosisNote: '', withHomeService: true,
    })).resolves.toBeDefined();
  });
});
