import type { MailMessage } from './partner-mailer.js';

const MAX_MESSAGES = 50;
const TTL_MS = 60 * 60 * 1000;
type Stored = MailMessage & { queuedAt: string };
const messages: Stored[] = [];

export function pushDevMail(message: MailMessage): void {
  const now = Date.now();
  while (messages.length && now - Date.parse(messages[0]!.queuedAt) >= TTL_MS) messages.shift();
  messages.push({ ...message, queuedAt: new Date(now).toISOString() });
  while (messages.length > MAX_MESSAGES) messages.shift();
}

export function listDevMail(): Stored[] {
  const now = Date.now();
  while (messages.length && now - Date.parse(messages[0]!.queuedAt) >= TTL_MS) messages.shift();
  return messages.slice().reverse();
}

export function clearDevMail(): void {
  messages.length = 0;
}
