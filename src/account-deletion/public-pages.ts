// Public pages Google Play links to: the privacy policy and the account
// deletion page. Plain HTML with no scripts (helmet's CSP blocks inline JS);
// the deletion form is an ordinary form POST.

export const CONTACT_EMAIL = 'info@conzotplus.click';
const UPDATED = '22 December 2026';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const layout = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · CONZOT+</title>
<style>
  :root { --text:#0A0B1E; --muted:#5B6075; --accent:#0E16FF; --bg:#FFFFF0; --card:#FFFFFF; --line:#E5E7EB; }
  @media (prefers-color-scheme: dark) { :root { --text:#ECEDF5; --muted:#A3A7BD; --accent:#7C83FF; --bg:#0D0E1A; --card:#161827; --line:#2A2D40; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 32px 16px 64px; }
  header { margin-bottom: 24px; }
  .brand { font-weight: 800; color: var(--accent); letter-spacing: -0.3px; }
  h1 { font-size: 28px; line-height: 1.2; margin: 8px 0 4px; letter-spacing: -0.5px; }
  h2 { font-size: 19px; margin: 32px 0 8px; }
  p, li { color: var(--text); }
  .muted { color: var(--muted); font-size: 14px; }
  ul { padding-left: 20px; }
  li { margin: 4px 0; }
  a { color: var(--accent); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 20px; margin: 16px 0; }
  label { display:block; font-weight:600; font-size:14px; margin: 14px 0 6px; }
  input, textarea { width:100%; padding:12px; border:1px solid var(--line); border-radius:10px; font:inherit; background:var(--bg); color:var(--text); }
  textarea { min-height: 90px; resize: vertical; }
  button { margin-top: 18px; width:100%; padding:14px; border:0; border-radius:12px; background:#B91C1C; color:#fff; font:inherit; font-weight:700; cursor:pointer; }
  .ok { border-color:#16A34A; }
  .err { color:#B91C1C; font-weight:600; }
  ol li { margin: 6px 0; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;

export const privacyPolicyPage = () =>
  layout(
    'Privacy policy',
    `<header>
  <div class="brand">CONZOT+</div>
  <h1>Privacy policy</h1>
  <div class="muted">Last updated ${UPDATED}</div>
</header>

<p>CONZOT+ is an app by Piolife for online health consultations, prescriptions, pharmacy and laboratory orders, and emergency ambulance requests. This policy explains what personal data the app collects, why, who it is shared with, and the choices you have. It applies to everyone who uses the app: patients, doctors, pharmacies, laboratories and emergency service providers.</p>
<p>Piolife is responsible for your data. Contact us at <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>

<h2>Data we collect</h2>
<ul>
  <li><strong>Account details:</strong> name, email address, phone number, password (stored only as a secure hash), gender, date of birth, marital status, country and state of origin and residence, and profile photo.</li>
  <li><strong>Health information:</strong> the health issues you choose, consultation notes, complaints, diagnoses, advice, prescriptions, referrals, and laboratory test orders.</li>
  <li><strong>Location:</strong> your device's location when you look for nearby pharmacies, laboratories or ambulances, or request emergency help, and the address of a facility you register.</li>
  <li><strong>Wallet and payments:</strong> PioCoin balance, transactions, loans, subscriptions and payouts. Card payments are handled by Paystack; the app never receives or stores your card number.</li>
  <li><strong>Provider details (doctors, pharmacies, laboratories, emergency services):</strong> professional certificates and licences, specialties, languages, facility name and address, and bank account details for payouts.</li>
  <li><strong>Calls:</strong> consultations use live video and voice. The app uses your camera and microphone only during a call. Calls are not recorded.</li>
  <li><strong>Device data:</strong> a push notification token so we can alert you about calls, payments and emergencies.</li>
  <li><strong>Referrals:</strong> the referral code used when you signed up.</li>
</ul>

<h2>How we use it</h2>
<ul>
  <li>To create and secure your account, and to verify your email.</li>
  <li>To connect you with a suitable doctor, pharmacy, laboratory or ambulance, and to let a doctor see your patient file during your consultation.</li>
  <li>To run your wallet: payments, loans, subscriptions, provider earnings and payouts, and the welcome and referral bonuses.</li>
  <li>To send notifications about calls, prescriptions, payments and emergencies.</li>
  <li>To prevent fraud and abuse, keep records the law requires, and answer support requests.</li>
</ul>
<p>We do not sell your personal data and we do not use it for advertising.</p>

<h2>Who we share it with</h2>
<ul>
  <li><strong>Healthcare providers on CONZOT+:</strong> the doctor you consult sees your patient ID, first name, gender, age, the issues you chose, and your previous consultations. A pharmacy or laboratory sees the prescription or test order you send it. An emergency provider sees your location and contact details when you request help.</li>
  <li><strong>Service providers that run the app for us:</strong> Paystack (payments), Stream (video and voice calls), Google Firebase (push notifications), Google Sign-In (if you choose it), Google Maps (turning addresses into map locations), Cloudinary (photos and documents), Resend (emails), MongoDB Atlas (database) and Railway (servers). They process data only to provide their service to us.</li>
  <li><strong>Authorities:</strong> when the law requires it.</li>
</ul>

<h2>How long we keep it</h2>
<p>We keep your data while your account is open. When you delete your account, we remove your name, contact details, photo, documents, bank details and location within 30 days. Consultation, prescription and payment records are kept, without your contact details, for as long as medical and financial record-keeping laws require.</p>

<h2>Security</h2>
<p>Data is sent over encrypted connections (HTTPS). Passwords are hashed. Only you, the healthcare provider treating you, and authorised Piolife staff can see your health records.</p>

<h2>Your rights</h2>
<p>Under the Nigeria Data Protection Act 2023 and similar laws, you can ask to see, correct or delete your personal data, object to how we use it, or withdraw consent. Email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>. You can also complain to the Nigeria Data Protection Commission.</p>
<p>To delete your account, open the app and go to <strong>Settings → Delete account</strong>, or use <a href="/delete-account">this page</a>.</p>

<h2>Children</h2>
<p>You must be at least 18 to create an account. A parent or guardian can arrange care for a child from their own account.</p>

<h2>Changes</h2>
<p>If we change this policy, we will update the date above and, for important changes, tell you in the app.</p>`,
  );

export const deleteAccountPage = (state: { sent?: boolean; error?: string; values?: Record<string, string> } = {}) => {
  const v = state.values ?? {};
  const form = state.sent
    ? `<div class="card ok">
  <h2 style="margin-top:0">Request received</h2>
  <p>We will email the address you gave to confirm the account is yours, then delete it within 30 days. If you didn't mean to send this, email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>
</div>`
    : `<form class="card" method="post" action="/delete-account">
  <h2 style="margin-top:0">Request deletion</h2>
  ${state.error ? `<p class="err">${esc(state.error)}</p>` : ''}
  <label for="email">Email address on your account</label>
  <input id="email" name="email" type="email" required maxlength="254" value="${esc(v.email ?? '')}" autocomplete="email">
  <label for="phoneNumber">Phone number on your account (optional, helps us find it)</label>
  <input id="phoneNumber" name="phoneNumber" type="tel" maxlength="20" value="${esc(v.phoneNumber ?? '')}" autocomplete="tel">
  <label for="reason">Why are you leaving? (optional)</label>
  <textarea id="reason" name="reason" maxlength="500">${esc(v.reason ?? '')}</textarea>
  <button type="submit">Request account deletion</button>
</form>`;

  return layout(
    'Delete your account',
    `<header>
  <div class="brand">CONZOT+</div>
  <h1>Delete your CONZOT+ account</h1>
  <div class="muted">CONZOT+ by Piolife</div>
</header>

<h2>In the app (fastest)</h2>
<ol>
  <li>Open CONZOT+ and sign in.</li>
  <li>Go to <strong>Settings</strong>.</li>
  <li>Tap <strong>Delete account</strong> and confirm.</li>
</ol>
<p>Your account is locked straight away and deleted within 30 days.</p>

<h2>Without the app</h2>
<p>Fill in the form below, or email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> from the address on your account.</p>
${form}

<h2>What is deleted</h2>
<ul>
  <li>Your name, email, phone number, date of birth, gender and profile photo.</li>
  <li>Your login (password and Google sign-in) and push notification token.</li>
  <li>For providers: certificates, licences, bank details, facility name, address and location.</li>
</ul>

<h2>What is kept, and for how long</h2>
<ul>
  <li>Consultation, prescription and laboratory records are kept, without your name or contact details, for as long as medical record-keeping laws require.</li>
  <li>Wallet and payment records are kept, without your name or contact details, for as long as financial and tax laws require.</li>
</ul>

<h2>Before you delete</h2>
<ul>
  <li>Any PioCoin balance left in your wallet is lost. Spend it, or providers can withdraw with <strong>Credit Me</strong> first.</li>
  <li>An outstanding loan must be repaid, and an open payout finished, before the account can be deleted.</li>
</ul>
<p class="muted">Read our <a href="/privacy-policy">privacy policy</a>.</p>`,
  );
};
