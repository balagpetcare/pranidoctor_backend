// Sends diagnostic notifications only to the two local Android emulators.
// Run from the backend directory with --send and either chat, call, or end.
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { importPKCS8, SignJWT } from 'jose';

const mode = process.argv[3];
if (process.argv[2] !== '--send' || !['chat', 'call', 'end'].includes(mode)) {
  console.log('Usage: node scripts/verify-fcm-emulators.mjs --send chat|call|end');
  process.exit(1);
}
const devices = [
  ['emulator-5554', 'com.pranidoctor.user.pranidoctor_user'],
  ['emulator-5556', 'com.pranidoctor.partner'],
];
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 10000 }).trim();
const tokens = devices.map(([serial, app]) => {
  if (adb('-s', serial, 'shell', 'getprop', 'ro.kernel.qemu') !== '1') {
    throw new Error('Only Android emulators are supported');
  }
  const xml = adb('-s', serial, 'shell', 'run-as', app, 'cat', 'shared_prefs/com.google.android.gms.appid.xml');
  const stored = xml.match(/<string name="\|T\|128867499381\|\*">([^<]+)<\/string>/)?.[1];
  const token = stored && JSON.parse(stored.replace(/&quot;/g, '"').replace(/&amp;/g, '&')).token;
  if (!token || !/^[A-Za-z0-9_:\-]+$/.test(token)) throw new Error('Emulator token unavailable');
  return token;
});
const { FCM_PROJECT_ID: project, FCM_CLIENT_EMAIL: email, FCM_PRIVATE_KEY: raw } = process.env;
if (project !== 'prani-doctor' || !email || !raw) throw new Error('Unexpected or missing FCM configuration');
const key = await importPKCS8(raw.replace(/\\n/g, '\n').trim(), 'RS256');
const now = Math.floor(Date.now() / 1000);
const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
  .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setIssuer(email).setSubject(email)
  .setAudience('https://oauth2.googleapis.com/token').setIssuedAt(now).setExpirationTime(now + 3600).sign(key);
const auth = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  signal: AbortSignal.timeout(15000),
});
const { access_token: access } = await auth.json();
if (!auth.ok || !access) throw new Error('FCM authentication failed');
for (let i = 0; i < tokens.length; i++) {
  const data = mode === 'chat' ? { type: 'chat_message', conversationId: 'diagnostic' }
    : mode === 'call' ? { type: 'incoming_call', callId: '00000000000000000000', ringSeconds: '30',
        expiresAt: new Date(Date.now() + 30000).toISOString() }
    : { type: 'call_ended', callId: '00000000000000000000' };
  const message = {
    token: tokens[i], data, android: { priority: 'HIGH', ttl: '30s' },
    ...(mode === 'chat' ? { notification: { title: 'PraniDoctor test', body: 'Diagnostic message' },
      android: { priority: 'HIGH', ttl: '30s', notification: { channel_id: 'pranidoctor_chat', tag: 'diagnostic' } } } : {}),
  };
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }), signal: AbortSignal.timeout(15000),
  });
  console.log(devices[i][0], mode, 'FCM status', response.status);
  if (!response.ok) process.exitCode = 1;
}
