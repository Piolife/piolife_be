/**
 * seed-local.ts — test accounts for local testing, one per role.
 *
 * Run (after `npm run seed:issues`, so the doctor has specialties):
 *   npm run seed:local
 *
 * Every account is already verified, so no email code is needed. All share the
 * password below. Re-running resets these accounts, their wallets, stock,
 * consultations, reports, orders, emergencies and alerts.
 *
 * Facilities are placed at SEED_LAT/SEED_LNG (default: Ikeja, Lagos). Nearby
 * pharmacy/lab search uses a 50 km radius, so if you are testing elsewhere run:
 *   SEED_LAT=9.07 SEED_LNG=7.40 npm run seed:local
 *
 * Refuses to run against the default `test` database (production data) or a
 * URL with no database name.
 */
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import * as bcrypt from 'bcryptjs';
import { Model } from 'mongoose';
import * as dotenv from 'dotenv';
import { AppModule } from '../src/app.module';
import { User } from '../src/user/Schema/user.schema';
import { UserRole } from '../src/user/enum/user.enum';
import { Wallet } from '../src/wallet/schema/wallet.schema';
import { PharmacyStock } from '../src/pharmacy-stock/schema/pharmacy-stock.schema';
import { MedLabStock } from '../src/medLab-stock/schema/medlab-stock.schema';
import { MedicalIssue } from '../src/medical-issues/schema/medical-issue.schema';
import { Consultations } from '../src/sessions/schema/consultations.schema';
import { Prescription } from '../src/sessions/schema/prescription.schema';
import { PharmacySale } from '../src/pharmacy-stock/schema/pharmacyOrder.schema';
import { MedLabOrder } from '../src/medLab-stock/schema/laborder.schema';
import { EmergencyStock } from '../src/emergency/schema/emergency.schema';
import { AdminAlert } from '../src/admin/schema/admin-alert.schema';
import { Payout } from '../src/wallet/schema/payout.schema';
import { AccountDeletionRequest } from '../src/account-deletion/schema/deletion-request.schema';

dotenv.config();

const PASSWORD = 'Test1234!';
const CLIENT_BALANCE = 500_000;
const LAT = Number(process.env.SEED_LAT ?? 6.6018);
const LNG = Number(process.env.SEED_LNG ?? 3.3515);

const assertLocalDatabase = () => {
  const url = process.env.MONGODB_URL ?? '';
  const dbName = url.split('?')[0].split('/').slice(3).join('/');
  if (!dbName || dbName === 'test') {
    console.error(
      `Refusing to seed: MONGODB_URL points at "${dbName || '(default: test)'}", which may hold real data.\n` +
        'Add a local database name to MONGODB_URL in .env, e.g. .../piolife_local?retryWrites=true',
    );
    process.exit(1);
  }
  return dbName;
};

const bank = [{ bankName: 'GTBank', accountName: 'Test Account', accountNumber: '0123456789' }];

async function main() {
  const dbName = assertLocalDatabase();
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });

  const users = app.get<Model<any>>(getModelToken(User.name));
  const wallets = app.get<Model<any>>(getModelToken(Wallet.name));
  const drugs = app.get<Model<any>>(getModelToken(PharmacyStock.name));
  const tests = app.get<Model<any>>(getModelToken(MedLabStock.name));
  const issues = app.get<Model<any>>(getModelToken(MedicalIssue.name));

  const allIssues = await issues.find().select('_id name').lean();
  const allIssueIds = allIssues.map((i: any) => String(i._id));
  // "Others" is a patient choice; the test doctor reaches those patients
  // through General Medicine, like a real general practitioner would
  const doctorSpecialties = allIssues.filter((i: any) => !/^others$/i.test(i.name)).map((i: any) => String(i._id));
  if (!allIssueIds.length) {
    console.warn('No medical issues found — run `npm run seed:issues` first, or the doctor will never be matched.');
  }

  const password = await bcrypt.hash(PASSWORD, 10);
  const common = {
    password,
    isVerified: true,
    status: 'active',
    policyAgreement: true,
    payoutPending: false,
    profilePicture: '',
    gender: 'female',
    maritalStatus: 'single',
    dateOfBirth: '1990-01-01',
    countryOfOrigin: 'Nigeria',
    countryOfResidence: 'Nigeria',
    stateOfOrigin: 'Lagos',
    stateOfResidence: 'Lagos',
  };
  const facility = {
    latitude: LAT,
    longitude: LNG,
    localGovernmentArea: 'Ikeja',
    ward: 'Ward A',
    officerInCharge: 'Officer Test',
    alternatePhoneNumber: '08030000009',
    bankDetails: bank,
  };

  const accounts: { label: string; balance: number; doc: any }[] = [
    {
      label: 'Client',
      balance: CLIENT_BALANCE,
      doc: { ...common, role: UserRole.CLIENT, email: 'client@piolife.test', firstName: 'Ada', lastName: 'Client', phoneNumber: '08030000001', username: 'adac000001cl' },
    },
    {
      label: 'Doctor',
      balance: 0,
      doc: {
        ...common,
        role: UserRole.MEDICAL_PRACTITIONER,
        email: 'doctor@piolife.test',
        firstName: 'Chi',
        lastName: 'Doctor',
        gender: 'male',
        phoneNumber: '08030000002',
        username: 'DR000002CHI',
        specialty: doctorSpecialties,
        languageProficiency: ['English', 'Igbo', 'Yoruba', 'Hausa'],
        degreeCertificate: 'https://example.com/degree.pdf',
        currentPracticeLicense: 'https://example.com/licence.pdf',
        bankDetails: bank,
        isOnline: true,
      },
    },
    {
      label: 'Pharmacy',
      balance: 0,
      doc: { ...common, ...facility, role: UserRole.PHAMACY_SERVICES, email: 'pharmacy@piolife.test', firstName: 'Test Pharmacy', lastName: 'Officer Test', pharmacyName: 'Test Pharmacy', phoneNumber: '08030000003', username: 'LA0003ikeja0009warda-testpharmacy', homeServiceFee: 3000 },
    },
    {
      label: 'Medical lab',
      balance: 0,
      doc: { ...common, ...facility, role: UserRole.MEDICAL_LAB_SERVICES, email: 'lab@piolife.test', firstName: 'Test Lab', lastName: 'Officer Test', medicalLabName: 'Test Lab', phoneNumber: '08030000004', username: 'LA0004ikeja0009warda-testlab', homeServiceFee: 3000 },
    },
    {
      label: 'Emergency',
      balance: 0,
      doc: { ...common, ...facility, role: UserRole.EMERGENCY_SERVICES, email: 'emergency@piolife.test', firstName: 'Test Ambulance', lastName: 'Officer Test', hospitalName: 'Test Ambulance Service', phoneNumber: '08030000005', username: 'LA0005ikeja0009warda-testambulance' },
    },
    {
      label: 'Admin',
      balance: 0,
      doc: { ...common, role: UserRole.ADMIN, email: 'admin@piolife.test', firstName: 'Admin', lastName: 'Test', phoneNumber: '08030000006', username: 'admin-test' },
    },
  ];

  const created: Record<string, string> = {};
  for (const { label, balance, doc } of accounts) {
    const user = await users.findOneAndUpdate(
      { email: doc.email, role: doc.role },
      { $set: doc },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    const userId = String(user._id);
    created[label] = userId;

    await wallets.deleteMany({ userId });
    await wallets.create({ userId, balance, loanBalance: 0, loanEligibility: 20000, transactions: [] });
  }

  // Everything these accounts did in earlier test runs
  const ids = Object.values(created);
  const model = (name: string) => app.get<Model<any>>(getModelToken(name));
  await model(Consultations.name).deleteMany({ $or: [{ userId: { $in: ids } }, { practitionerId: { $in: ids } }] });
  await model(Prescription.name).deleteMany({ $or: [{ userId: { $in: ids } }, { practitionerId: { $in: ids } }] });
  await model(PharmacySale.name).deleteMany({ $or: [{ userId: { $in: ids } }, { practitionerId: { $in: ids } }] });
  await model(MedLabOrder.name).deleteMany({ $or: [{ userId: { $in: ids } }, { medLabId: { $in: ids } }] });
  await model(EmergencyStock.name).deleteMany({ $or: [{ caller: { $in: ids } }, { facility: { $in: ids } }] });
  await model(AdminAlert.name).deleteMany({ userId: { $in: ids } });
  await model(Payout.name).deleteMany({ userId: { $in: ids } });
  await model(AccountDeletionRequest.name).deleteMany({
    $or: [{ userIds: { $in: ids } }, { email: /@piolife\.test$/ }],
  });

  await drugs.deleteMany({ user: created['Pharmacy'] });
  await drugs.insertMany(
    [
      { name: 'paracetamol 500mg', description: 'Pain and fever relief, pack of 12', price: 500, quantity: 100 },
      { name: 'amoxicillin 500mg', description: 'Antibiotic, pack of 21 capsules', price: 2500, quantity: 40 },
      { name: 'artemether-lumefantrine', description: 'Malaria treatment, full course', price: 3500, quantity: 30 },
      { name: 'oral rehydration salts', description: 'For dehydration, 10 sachets', price: 800, quantity: 60 },
      { name: 'vitamin c 1000mg', description: 'Immune support, 30 tablets', price: 1500, quantity: 3 },
    ].map((d) => ({ ...d, user: created['Pharmacy'], image: '', status: 'AVAILABLE' })),
  );

  await tests.deleteMany({ user: created['Medical lab'] });
  await tests.insertMany(
    [
      { name: 'malaria parasite test', price: 2000 },
      { name: 'full blood count', price: 5000 },
      { name: 'urinalysis', price: 3000 },
      { name: 'ultrasound scan', price: 10000 },
    ].map((t) => ({ ...t, user: created['Medical lab'] })),
  );

  await app.close();

  console.log(`\nSeeded database "${dbName}". Every account's password: ${PASSWORD}\n`);
  for (const { label, doc, balance } of accounts) {
    const extra = balance ? `  (wallet: PC ${balance.toLocaleString()})` : '';
    console.log(`  ${label.padEnd(12)} ${doc.email.padEnd(24)} role: ${doc.role}${extra}`);
  }
  console.log(`\nFacilities are at ${LAT}, ${LNG}. Doctor covers ${doctorSpecialties.length} specialties.\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
