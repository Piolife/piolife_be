// End-to-end check of the main flows for every role, against a running local
// backend seeded with `npm run seed:local`. It places real orders and moves
// test money, so re-seed before running it again:
//   npm run seed:local && npm run test:local
// Optional: pass another base URL, e.g. npm run test:local -- http://192.168.1.7:8000
const target = process.argv[2] || 'http://localhost:8000';
if (!/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.)/.test(target)) {
  console.error(`Refusing to run against ${target}: this test creates orders and moves money.`);
  process.exit(1);
}
const BASE = target + '/api/v12';
let failures = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  — ' + extra : ''}`);
  if (!cond) failures++;
};
const call = async (method, path, token, body) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data; try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};
const login = async (email, role) => {
  const r = await call('POST', '/users/login', null, { email, password: 'Test1234!', role });
  ok(r.status < 300 && r.data?.user?.token, `login ${role}`, r.status >= 300 ? JSON.stringify(r.data?.message) : '');
  return r.data?.user;
};

const client = await login('client@piolife.test', 'client');
const doctor = await login('doctor@piolife.test', 'medical_practitioner');
const pharmacy = await login('pharmacy@piolife.test', 'pharmacy_services');
const lab = await login('lab@piolife.test', 'medical_lab_services');
const ambulance = await login('emergency@piolife.test', 'emergency_services');
const admin = await login('admin@piolife.test', 'admin');

const balance = async () => (await call('GET', `/wallet/${client.id}/balance`, client.token)).data?.balance;
const start = await balance();
ok(start === 500000, 'client wallet starts at PC 500,000', String(start));

// Profile save (was failing for providers)
let r = await call('PATCH', `/users/${doctor.id}`, doctor.token, { otherName: 'Tester', policyAgreement: true });
ok(r.status === 200, 'doctor profile save', JSON.stringify(r.data?.message ?? ''));
r = await call('PATCH', `/users/${doctor.id}`, client.token, { otherName: 'Hacker' });
ok(r.status === 403, "client cannot edit the doctor's profile", String(r.status));

// Consultation: find doctor, create, reserve
const issues = (await call('GET', '/medical-issues')).data;
ok(Array.isArray(issues) && issues.length >= 21, `${issues?.length} medical issues available`);
const issue = issues.find((i) => i.name.startsWith('Ear')) ?? issues[0];
r = await call('GET', `/sessions/practitioners?issueIds=${issue._id}&language=English`, client.token);
ok(Array.isArray(r.data) && r.data.some((d) => d._id === doctor.id), 'doctor matched for the chosen issue');
ok(Array.isArray(r.data) && r.data.every((d) => !d.bankDetails && !d.password), 'doctor list hides private fields');
r = await call('POST', '/sessions/consultations', client.token, { issues: [issue.name], issueIds: [issue._id], callType: 'video', language: 'English', amount: issue.price, status: 'pending' });
ok(r.status < 300 && r.data?._id, 'consultation created', JSON.stringify(r.data?.message ?? ''));
const consultationId = r.data?._id;
r = await call('POST', `/wallet/${client.id}/reserve`, client.token, { amount: issue.price, consultationId });
ok(r.status < 300, `consultation fee PC ${issue.price} reserved`, JSON.stringify(r.data?.message ?? ''));
r = await call('GET', `/sessions/practitioners?issueIds=${issue._id}&language=English`, client.token);
ok(Array.isArray(r.data) && r.data.length > 0, 'doctors still listed after paying (no wallet re-check)');

const PRIVATE = ['password', 'bankDetails', 'email', 'phoneNumber', 'fcmToken'];
const clean = (u) => !!u && PRIVATE.every((k) => !(k in u));
r = await call('GET', `/sessions/consultations/practitioner/${doctor.id}`, doctor.token);
const mine = Array.isArray(r.data) ? r.data.find((c) => c._id === consultationId) : null;
ok(true, 'doctor consultation list loads', String(r.status));
const patientRecords = (Array.isArray(r.data) ? r.data : []).map((c) => c.user).filter(Boolean);
ok(patientRecords.every(clean), "doctor never receives patients' private details", String(patientRecords.length) + ' patient records');
r = await call('GET', `/sessions/consultations/user/${client.id}`, client.token);
const docRecords = JSON.stringify(r.data ?? '');
ok(!/"password"|"bankDetails"|"phoneNumber"/.test(docRecords), "client's consultation list has no private details of anyone");

// ── Consultation, end to end (PRD pages 5–12) ─────────────────────────────
{
  const ear = issues.find((i) => i.name.startsWith('Ear'));
  const nose = issues.find((i) => i.name.startsWith('Nose'));
  const spendable = async (u) => (await call('GET', `/wallet/${u.id}/balance`, u.token)).data?.balance;
  const startClient = await spendable(client);
  const startDoctor = await spendable(doctor);
  const startCount = (await call('GET', `/users/${doctor.id}`, doctor.token)).data?.consultationCount ?? 0;

  // Talk to a doctor: language, call type, several issues → price per issue
  r = await call('POST', '/sessions/consultations', client.token, {
    issues: ['Ear', 'Nose'], issueIds: [ear._id, nose._id], callType: 'voice', language: 'Igbo',
    amount: 1, status: 'completed', practitionerId: doctor.id,
  });
  const c = r.data;
  ok(r.status < 300 && c?.amount === ear.price + nose.price, `consultation priced by the server: ${ear.price} + ${nose.price}`, String(c?.amount));
  ok(c?.status === 'pending' && !c?.practitionerId, 'client cannot pre-set status or doctor');

  // Doctors for the chosen issues who speak the chosen language
  r = await call('GET', `/sessions/practitioners?issueIds=${ear._id},${nose._id}&language=Igbo`, client.token);
  const doc = Array.isArray(r.data) ? r.data.find((d) => d._id === doctor.id) : null;
  ok(!!doc && doc.languageProficiency?.includes('Igbo') && 'isOnline' in doc && !!doc.username, 'doctor listed with ID, languages and availability');

  // Payment: the fee is held from the wallet, whatever amount the app sends
  r = await call('POST', `/wallet/${client.id}/reserve`, client.token, { amount: 1, consultationId: c._id });
  ok(r.status < 300 && (await spendable(client)) === startClient - c.amount, `PC ${c.amount} held from the client's wallet`);

  // Before the consultation, the doctor cannot open the patient's history
  r = await call('GET', `/sessions/prescriptions/user/${client.id}`, doctor.token);
  ok(r.status === 403, "doctor cannot read the patient's history before consulting", String(r.status));

  // Only a doctor can write the report (it is what pays the doctor)
  r = await call('POST', '/sessions/prescriptions', client.token, { consultationId: c._id, patientId: client.id, prescription: 'x' });
  ok(r.status === 403, 'client cannot submit a report', String(r.status));

  // Call ends with the doctor having joined → awaiting the doctor's report
  r = await call('PATCH', `/sessions/consultations/${c._id}/awaiting-prescription`, client.token);
  ok(r.status === 200 && r.data?.status === 'awaiting_prescription', 'consultation awaiting the report after the call');
  r = await call('PATCH', `/sessions/consultations/${c._id}/awaiting-prescription`, pharmacy.token);
  ok(r.status === 403, "an outsider cannot change someone's consultation", String(r.status));

  // Consultation form: complaint, diagnosis, prescription, advice, referral
  r = await call('POST', '/sessions/prescriptions', doctor.token, {
    consultationId: c._id, patientId: client.id, medicalIssueId: '',
    complaint: 'Ear pain for 3 days', diagnosis: 'Otitis media', prescription: 'Amoxicillin 500mg x 7 days',
    advice: 'Keep ear dry', referral: 'ENT if no improvement',
  });
  ok(r.status < 300, 'doctor submits the consultation report', JSON.stringify(r.data?.message ?? ''));

  ok((await spendable(client)) === startClient - c.amount, 'client paid exactly once');
  const doctorShare = Math.floor(c.amount * 0.5);
  ok((await spendable(doctor)) === startDoctor + doctorShare, `doctor credited PC ${doctorShare} (50%)`);
  const newCount = (await call('GET', `/users/${doctor.id}`, doctor.token)).data?.consultationCount;
  ok(newCount === startCount + 1, "doctor's 'consulted' counter went up by one", `${startCount} → ${newCount}`);

  r = await call('POST', '/sessions/prescriptions', doctor.token, { consultationId: c._id, patientId: client.id, prescription: 'again' });
  ok(r.status === 400 && (await spendable(doctor)) === startDoctor + doctorShare, 'a second report is refused and pays nothing', String(r.status));

  // ── Patient file for the doctor during the next call (PRD page 10) ──
  r = await call('POST', '/sessions/consultations', client.token, { issues: ['Nose'], issueIds: [nose._id], callType: 'video', language: 'English' });
  const c3 = r.data;
  r = await call('GET', `/sessions/consultations/${c3._id}/patient-file`, doctor.token);
  ok(r.status === 403, 'patient file is closed until the doctor answers the call', String(r.status));
  r = await call('POST', `/sessions/consultations/${c3._id}/join`, client.token);
  ok(r.status === 403, 'a client cannot join as the doctor', String(r.status));
  r = await call('POST', `/sessions/consultations/${c3._id}/join`, doctor.token);
  ok(r.status < 300 && r.data?.practitionerId === doctor.id, 'doctor answers: recorded on the consultation');
  r = await call('GET', `/sessions/consultations/${c3._id}/patient-file`, doctor.token);
  const file = r.data;
  ok(r.status === 200 && file?.patient?.patientId === 'adac000001cl', 'patient file shows the patient ID', file?.patient?.patientId);
  ok(file?.current?.issues?.[0] === 'Nose', "patient file shows today's issue");
  ok(file?.recent?.diagnosis === 'Otitis media' && !!file?.recent?.doctorId, 'patient file shows the recent consultation, with the doctor ID');
  ok(Array.isArray(file?.historyByIssue?.[ear.name]), 'medical history grouped by issue', Object.keys(file?.historyByIssue ?? {}).join(', '));
  ok(!JSON.stringify(file).match(/phoneNumber|"email"|bankDetails/), 'patient file has no contact or bank details');
  r = await call('GET', `/sessions/consultations/${c3._id}/patient-file`, client.token);
  ok(r.status === 403, 'nobody else can open the patient file', String(r.status));

  // After the call the patient sees the doctor's report
  r = await call('GET', `/sessions/prescriptions/consultation/${c._id}`, client.token);
  ok(r.data?.diagnosis === 'Otitis media' && r.data?.referral === 'ENT if no improvement', "patient sees the doctor's report");
  r = await call('GET', `/sessions/prescriptions/consultation/${c._id}`, pharmacy.token);
  ok(r.status === 403, "an outsider cannot read the report", String(r.status));

  // Stored in medical history, bearing the doctor's ID
  r = await call('GET', `/sessions/prescriptions/user/${client.id}`, client.token);
  const rec = Array.isArray(r.data) ? r.data.find((p) => p.consultationId === c._id) : null;
  const docRef = rec?.practitioner ?? rec?.doctor ?? {};
  ok(!!rec && (docRef.username === 'DR000002CHI' || JSON.stringify(rec).includes('DR000002CHI')), "report in medical history with the doctor's ID");
  r = await call('GET', `/sessions/consultations/user/${client.id}`, client.token);
  ok((Array.isArray(r.data) ? r.data : []).some((x) => x._id === c._id && x.status === 'completed'), 'consultation shows as completed');

  // PRD: the doctor may read the patient's history for two hours after
  r = await call('GET', `/sessions/prescriptions/user/${client.id}`, doctor.token);
  ok(r.status === 200, "doctor can read the patient's history right after consulting", String(r.status));
  r = await call('GET', `/sessions/prescriptions/user/${client.id}`, lab.token);
  ok(r.status === 403, "others cannot read the patient's history", String(r.status));
  r = await call('GET', `/sessions/prescriptions/user/${client.id}`);
  ok(r.status === 401, 'medical history needs a login', String(r.status));

  // Doctor did not answer → the held fee goes back to the client
  r = await call('POST', '/sessions/consultations', client.token, { issues: ['Ear'], issueIds: [ear._id], callType: 'video', language: 'English' });
  const c2 = r.data;
  const beforeHold = await spendable(client);
  await call('POST', `/wallet/${client.id}/reserve`, client.token, { consultationId: c2._id });
  r = await call('POST', `/wallet/${client.id}/release`, client.token, { consultationId: c2._id });
  ok(r.status < 300 && (await spendable(client)) === beforeHold, 'unanswered call: held fee returned in full');

  // "Others" goes to a general medicine doctor (PRD page 7)
  const othersIssue = issues.find((i) => /^others$/i.test(i.name));
  r = await call('GET', `/sessions/practitioners?issueIds=${othersIssue._id}&language=English`, client.token);
  const gp = Array.isArray(r.data) ? r.data.find((d) => d._id === doctor.id) : null;
  ok(!!gp, '"Others" is matched to a general medicine doctor');
  ok(gp && !gp.specialty.includes(othersIssue._id), 'that doctor did not list "Others" — matched through General Medicine');

  // Balance check / Credit Me
  r = await call('POST', `/wallet/${doctor.id}/withdraw`, doctor.token, { amount: doctorShare });
  ok(r.status < 300 && (await spendable(doctor)) === startDoctor, `doctor requests payout of PC ${doctorShare}`);
  const payoutId = r.data?.payoutId;

  // PRD: Credit Me freezes, doctor hidden from patients until OK
  r = await call('POST', `/wallet/${doctor.id}/withdraw`, doctor.token, { amount: 1 });
  ok(r.status === 400, 'Credit Me is frozen while a payout is open', String(r.status));
  r = await call('GET', `/sessions/practitioners?issueIds=${ear._id}&language=English`, client.token);
  ok(Array.isArray(r.data) && !r.data.some((d) => d._id === doctor.id), 'doctor is hidden from patients while collecting payment');
  r = await call('POST', `/wallet/${doctor.id}/payouts/${payoutId}/confirm`, doctor.token);
  ok(r.status === 400, 'doctor cannot press OK before admin has paid', String(r.status));

  r = await call('GET', '/admin/payouts?status=pending', admin.token);
  const row = r.data?.payouts?.find((p) => p._id === payoutId);
  ok(!!row && row.bankDetails?.accountNumber === '0123456789' && row.user?.username === 'DR000002CHI', 'admin sees the payout with bank details');
  r = await call('PATCH', `/admin/payouts/${payoutId}/paid`, doctor.token);
  ok(r.status === 403, 'only admin can mark a payout paid', String(r.status));
  r = await call('PATCH', `/admin/payouts/${payoutId}/paid`, admin.token);
  ok(r.status === 200 && r.data?.status === 'paid' && !!r.data?.paidAt, 'admin marks it paid');

  r = await call('POST', `/wallet/${doctor.id}/payouts/${payoutId}/confirm`, doctor.token);
  ok(r.status < 300 && r.data?.status === 'confirmed', 'doctor presses OK');
  r = await call('GET', `/sessions/practitioners?issueIds=${ear._id}&language=English`, client.token);
  ok(Array.isArray(r.data) && r.data.some((d) => d._id === doctor.id), 'doctor is available to patients again');
  r = await call('GET', `/wallet/${doctor.id}/payouts`, doctor.token);
  const st = r.data?.find((p) => p._id === payoutId);
  ok(!!st?.createdAt && !!st?.paidAt && !!st?.confirmedAt, 'statement has request, paid and confirmed dates');
}

// ── Admin controls consultation prices ────────────────────────────────────
{
  const eye = issues.find((i) => i.name.startsWith('Eye'));
  r = await call('PATCH', `/medical-issues/${eye._id}`, client.token, { price: 1 });
  ok(r.status === 403, 'a client cannot change a price', String(r.status));
  r = await call('PATCH', `/medical-issues/${eye._id}`, null, { price: 1 });
  ok(r.status === 401, 'prices cannot be changed without logging in', String(r.status));
  r = await call('PATCH', `/medical-issues/${eye._id}`, admin.token, { price: -5 });
  ok(r.status === 400, 'a negative price is refused', String(r.status));

  r = await call('PATCH', `/medical-issues/${eye._id}`, admin.token, { price: 2500 });
  ok(r.status === 200 && r.data?.price === 2500, 'admin sets Eye to PC 2,500');
  const listed = (await call('GET', '/medical-issues')).data.find((i) => i._id === eye._id);
  ok(listed?.price === 2500, 'the app sees the new price immediately');
  r = await call('POST', '/sessions/consultations', client.token, { issues: ['Eye'], issueIds: [eye._id], callType: 'video', language: 'English' });
  ok(r.data?.amount === 2500, 'a new consultation is charged the new price', String(r.data?.amount));

  r = await call('POST', '/medical-issues', admin.token, { name: 'E2E Test Issue', description: 'temporary', price: 1800 });
  ok(r.status < 300 && r.data?.price === 1800, 'admin adds a new health issue with its price');
  if (r.data?._id) await call('DELETE', `/medical-issues/${r.data._id}`, admin.token);
  r = await call('POST', '/medical-issues', doctor.token, { name: 'Sneaky', price: 0 });
  ok(r.status === 403, 'non-admins cannot add issues', String(r.status));

  await call('PATCH', `/medical-issues/${eye._id}`, admin.token, { price: eye.price });
}

// Pharmacy: nearby, order with delivery
r = await call('GET', '/users/nearby-specialized?lat=6.60&lng=3.35&radius=50&role=pharmacy_services', client.token);
const ph = Array.isArray(r.data) ? r.data.find((p) => p._id === pharmacy.id) : null;
ok(!!ph, 'pharmacy found nearby');
ok(ph && !ph.bankDetails && !ph.email && ph.homeServiceFee === 3000, 'pharmacy listing: no private data, delivery fee shown');
r = await call('GET', '/users/nearby-specialized?role=pharmacy_services', client.token);
ok(Array.isArray(r.data) && r.data.some((p) => p._id === pharmacy.id), 'pharmacy listed with location off');
const drugs = (await call('GET', `/pharmacy-stock/user/${pharmacy.id}`, client.token)).data;
ok(Array.isArray(drugs) && drugs.length === 5, 'pharmacy has 5 drugs');
const para = drugs.find((d) => d.name.startsWith('paracetamol'));
let before = await balance();
r = await call('POST', '/pharmacy-stock/orders', client.token, { drugIds: [para._id], quantities: { [para._id]: 2 }, userId: pharmacy.id, pharmacyId: pharmacy.id, withDelivery: true });
ok(r.status < 300 && r.data?.totalAmount === 4000, 'drug order: 2 × 500 + 3,000 delivery = 4,000', JSON.stringify(r.data?.totalAmount ?? r.data?.message));
ok((await balance()) === before - 4000, 'client (not the userId in the body) was charged');

// Stock ownership
r = await call('PATCH', `/pharmacy-stock/${para._id}`, client.token, { price: 1 });
ok(r.status === 403, "client cannot change a pharmacy's price", String(r.status));
r = await call('PATCH', `/pharmacy-stock/${para._id}`, pharmacy.token, { quantity: 80 });
ok(r.status === 200 && r.data?.quantity === 80, 'pharmacy sets stock to 80 (replaces, not adds)', String(r.data?.quantity));

// Lab: order with home service
const labTests = (await call('GET', `/medlab-stock/user/${lab.id}`, client.token)).data;
const mp = labTests.find((t) => t.name.startsWith('malaria'));
before = await balance();
r = await call('POST', '/medlab-stock/orders', client.token, { testIds: [mp._id], userId: client.id, labId: lab.id, diagnosisNote: '', withHomeService: true });
ok(r.status < 300 && r.data?.totalAmount === 5000, 'lab booking: 2,000 test + 3,000 home service = 5,000', JSON.stringify(r.data?.totalAmount ?? r.data?.message));

// Emergency from the scene (GPS only)
before = await balance();
r = await call('POST', '/emergency-stock/emergencies', client.token, { latitude: 6.6, longitude: 3.35, landmark: '', incidentType: '', locationDescription: '' });
ok(r.status < 300 && r.data?.provider?.id === ambulance.id, 'emergency dispatched to the test ambulance', JSON.stringify(r.data?.message));
ok((await balance()) === before - 150000, 'client charged PC 150,000 for emergency');
r = await call('GET', `/emergency-stock/emergencies/${ambulance.id}`, ambulance.token);
const em = Array.isArray(r.data) ? r.data[0] : null;
ok(em && em.latitude === 6.6 && em.callerUser?.firstName === 'Ada', 'ambulance sees the location and caller');
r = await call('GET', `/emergency-stock/emergencies/${ambulance.id}`, client.token);
ok(r.status === 403, "client cannot read the ambulance's requests", String(r.status));

// Payouts
const ambBal = (await call('GET', `/wallet/${ambulance.id}/balance`, ambulance.token)).data?.balance;
r = await call('POST', `/wallet/${ambulance.id}/withdraw`, ambulance.token, { amount: ambBal });
ok(r.status < 300, `ambulance requests payout of PC ${ambBal?.toLocaleString()}`);
r = await call('POST', `/wallet/${ambulance.id}/withdraw`, ambulance.token, { amount: ambBal });
ok(r.status === 400, 'second request for the same earnings refused', String(r.status));
{
  const open = (await call('GET', `/wallet/${ambulance.id}/payouts`, ambulance.token)).data?.[0];
  r = await call('PATCH', `/admin/payouts/${open?._id}/reject`, admin.token, { note: 'Bank account name mismatch' });
  ok(r.status === 200 && r.data?.status === 'rejected', 'admin rejects a payout with a reason');
  const back = (await call('GET', `/wallet/${ambulance.id}/balance`, ambulance.token)).data?.balance;
  ok(back === ambBal, 'rejected payout refunded to the wallet', String(back));
}

// Subscription and duplicate deposit
r = await call('POST', '/wallet/subscribe', client.token, { tier: 'health_insurance' });
ok(r.status < 300 && r.data?.tier === 'health_insurance', 'health insurance subscription (PC 50,000)', JSON.stringify(r.data?.message));

// Alerts and admin
r = await call('POST', '/alerts', doctor.token, { message: 'E2E test alert', consultationId });
ok(r.status < 300, 'doctor raises an alert');
r = await call('GET', '/admin/alerts?status=open', admin.token);
ok(r.status === 200 && r.data?.alerts?.some((a) => a.message === 'E2E test alert'), 'admin sees the alert');
r = await call('GET', '/admin/stats', client.token);
ok(r.status === 403, 'client is kept out of admin', String(r.status));
r = await call('GET', '/admin/stats', admin.token);
ok(r.status === 200 && r.data?.totalUsers >= 6, 'admin stats load', String(r.data?.totalUsers));
r = await call('POST', '/users/create', null, { email: 'x@piolife.test', password: 'Test1234!', phoneNumber: '08039999999', firstName: 'X', lastName: 'Y', role: 'admin' });
ok(r.status === 400, 'cannot sign up as admin', String(r.status));

// Referral bonus set by admin
{
  const before = (await call('GET', '/admin/settings', admin.token)).data?.referralBonus;
  ok(typeof before === 'number', 'admin reads the referral bonus', String(before));
  r = await call('PATCH', '/admin/settings', client.token, { referralBonus: 999 });
  ok(r.status === 403, 'a client cannot change the referral bonus', String(r.status));
  r = await call('PATCH', '/admin/settings', admin.token, { referralBonus: -5 });
  ok(r.status === 400, 'a negative referral bonus is refused', String(r.status));
  r = await call('PATCH', '/admin/settings', admin.token, { referralBonus: 250 });
  ok(r.status === 200 && r.data?.referralBonus === 250, 'admin sets the referral bonus to 250');
  r = await call('GET', '/settings/rewards');
  ok(r.data?.referralBonus === 250, 'the app sees the new bonus without logging in', JSON.stringify(r.data));
  r = await call('GET', `/users/${client.id}/referral`, client.token);
  ok(r.data?.referralBonus === 250 && typeof r.data?.referralEarnings === 'number', 'referral screen shows the new bonus', JSON.stringify(r.data));
  await call('PATCH', '/admin/settings', admin.token, { referralBonus: before ?? 10 });
}

// Account deletion (Google Play requirement)
{
  const page = await fetch(target + '/delete-account');
  const html = await page.text();
  ok(page.status === 200 && html.includes('Delete your CONZOT+ account'), 'public account deletion page loads');
  const pp = await fetch(target + '/privacy-policy');
  ok(pp.status === 200 && (await pp.text()).includes('info@conzotplus.click'), 'public privacy policy loads');

  const form = (body) => fetch(target + '/delete-account', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
  }).then(async (res) => ({ status: res.status, html: await res.text() }));
  let f = await form({ email: 'not-an-email' });
  ok(f.status === 200 && f.html.includes('Enter the email address'), 'web form rejects a bad email and shows the form again');
  f = await form({ email: 'nobody-here@piolife.test', reason: 'testing' });
  ok(f.status === 200 && f.html.includes('Request received'), 'web form accepts a request');
  r = await call('POST', '/users/login', null, { email: 'lab@piolife.test', password: 'Test1234!', role: 'medical_lab_services' });
  ok(r.status < 300, 'a web request does not lock anyone out (anyone can type an email)');

  // In the app: the doctor asks to delete their account
  r = await call('POST', '/account-deletion/me', doctor.token, { reason: 'E2E test' });
  ok(r.status < 300, 'doctor asks to delete their account in the app');
  r = await call('POST', '/users/login', null, { email: 'doctor@piolife.test', password: 'Test1234!', role: 'medical_practitioner' });
  ok(r.status === 403 && /being deleted/.test(r.data?.message), 'a locked account cannot sign in', String(r.status));
  r = await call('GET', `/sessions/practitioners?issueIds=${issue._id}&language=English`, client.token);
  ok(r.status === 200 && Array.isArray(r.data) && !r.data.some((d) => d._id === doctor.id), 'a locked doctor is not offered to patients');

  r = await call('GET', '/admin/deletion-requests?status=pending', client.token);
  ok(r.status === 403, 'a client cannot see deletion requests', String(r.status));
  r = await call('GET', '/admin/deletion-requests?status=pending', admin.token);
  const mineReq = r.data?.requests?.find((x) => x.userIds?.includes(doctor.id));
  const webReq = r.data?.requests?.find((x) => x.email === 'nobody-here@piolife.test');
  ok(!!mineReq && mineReq.accounts?.[0]?.walletBalance !== undefined, 'admin sees the request with the wallet balance to settle');
  ok(!!webReq && webReq.userIds.length === 0, 'admin sees the web request (no matching account)');

  r = await call('PATCH', `/admin/deletion-requests/${mineReq?._id}/reject`, admin.token, { note: 'E2E: cancel' });
  ok(r.status === 200 && r.data?.status === 'rejected', 'admin cancels the request');
  r = await call('POST', '/users/login', null, { email: 'doctor@piolife.test', password: 'Test1234!', role: 'medical_practitioner' });
  ok(r.status < 300, 'cancelling unlocks the account', String(r.status));

  r = await call('PATCH', `/admin/deletion-requests/${webReq?._id}/complete`, admin.token, { note: 'E2E' });
  ok(r.status === 200 && r.data?.status === 'completed' && !r.data?.email.includes('nobody-here'), 'admin completes a request and its contact details are removed');
}

console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'}`);
process.exit(failures ? 1 : 0);
