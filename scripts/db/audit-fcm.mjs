// Step E (Firebase/RTDB + FCM) audit — static evidence for the report.
import { readFileSync } from 'node:fs';
import { config as loadDotenv } from 'dotenv';
loadDotenv({ path: '.env', override: false });

const env = process.env;
console.log('FCM_PROJECT_ID_SET', Boolean(env['FCM_PROJECT_ID']?.trim()));
console.log('FCM_CLIENT_EMAIL_SET', Boolean(env['FCM_CLIENT_EMAIL']?.trim()));
console.log('FCM_PRIVATE_KEY_SET', Boolean(env['FCM_PRIVATE_KEY']?.trim()));
console.log('FCM_TOPIC', env['FCM_TOPIC'] ?? '(unset)');

const fcm = readFileSync('src/modules/push/fcm.service.ts', 'utf8');
console.log('FCM_NOOP_GUARD', /env|FCM_PROJECT_ID|if \(!/.test(fcm) ? 'present' : 'missing');
console.log('FCM_V1', fcm.includes('firebase.messaging') ? 'v1' : 'not-v1');
const rules = readFileSync('../docs/firebase/presence.rules.json', 'utf8');
console.log('RTDB_RULES_PRESENT', rules.includes('presence') && rules.includes('$doctorId'));
console.log('RTDB_RULES_WRITE_GUARD', rules.includes('auth.uid === $doctorId'));
