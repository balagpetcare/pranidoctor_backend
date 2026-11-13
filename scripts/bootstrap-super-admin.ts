/**
 * Interactive Super Admin bootstrap CLI.
 *
 * Run: npm run admin:bootstrap
 *
 * Prompts for email, optional BD mobile, and a hidden password, then creates a
 * SUPER_ADMIN user + AdminProfile inside a single transaction. Refuses to run
 * if a super admin already exists or email/phone is taken — never modifies
 * existing credentials. No output echoes passwords or hashes.
 */
import { createInterface, type Interface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { Writable } from 'node:stream';

import { loadEnvironment } from '../src/shared/config/load-env.js';
import { bdPhoneSchema, emailSchema } from '../src/shared/validation/common.schemas.js';
import { createSuperAdmin, PASSWORD_MIN, PASSWORD_MAX } from './bootstrap-super-admin-lib.js';

/** Read a line with terminal echo disabled (password input). */
function readHidden(rl: Interface, prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const muted = new Writable({
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    // Pause rl, ask on raw stdin with echo suppressed.
    rl.pause();
    output.write(prompt);
    const stdin = input;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode?.(true);
    let buf = '';
    const onData = (chunk: Buffer) => {
      for (const ch of chunk.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          output.write('\n');
          resolve(buf);
          return;
        }
        if (ch === '') {
          cleanup();
          output.write('\n');
          process.exit(130);
        }
        if (ch === '' || ch === '') {
          buf = buf.slice(0, -1);
          continue;
        }
        buf += ch;
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode?.(wasRaw ?? false);
      rl.resume();
      void muted;
    };
    stdin.on('data', onData);
    stdin.resume();
  });
}

async function main(): Promise<void> {
  const rl = createInterface({ input, output, terminal: true });

  output.write('Prani Doctor — Super Admin bootstrap\n');
  output.write('Creates one SUPER_ADMIN account. Existing credentials are never modified.\n\n');

  try {
    // Email
    let email = '';
    for (;;) {
      const raw = await rl.question('Admin email: ');
      const parsed = emailSchema.safeParse(raw.trim().toLowerCase());
      if (parsed.success) {
        email = parsed.data;
        break;
      }
      output.write(`Invalid email: ${parsed.error.issues[0]?.message ?? 'format'}\n`);
    }

    // Optional display name + BD mobile
    const name = (await rl.question('Display name [Super Admin]: ')).trim() || 'Super Admin';
    let phone: string | null = null;
    const phoneRaw = await rl.question('BD mobile (optional, e.g. 01712345678): ');
    if (phoneRaw.trim()) {
      const parsed = bdPhoneSchema.safeParse(phoneRaw.trim());
      if (!parsed.success) {
        output.write('Invalid Bangladesh mobile number. Aborting — no changes made.\n');
        process.exit(1);
      }
      phone = parsed.data;
    }

    // Password (hidden)
    const password = await readHidden(rl, `Password (min ${PASSWORD_MIN}, max ${PASSWORD_MAX}, hidden): `);
    const confirm = await readHidden(rl, 'Confirm password: ');
    if (password !== confirm) {
      output.write('Passwords do not match. Aborting — no changes made.\n');
      process.exit(1);
    }

    const { prisma, disconnectPrisma } = await import('../src/lib/prisma.js');
    try {
      const result = await createSuperAdmin(prisma, {
        email,
        phone,
        displayName: name,
        password,
      });
      output.write(`\nSuper Admin created: ${result.email} (role SUPER_ADMIN).\n`);
      output.write('Log in at POST /api/admin/auth/login with this email + password.\n');
    } finally {
      await disconnectPrisma();
    }
  } finally {
    rl.close();
  }
}

loadEnvironment();

main().catch((err: unknown) => {
  // Print message only — errors may carry objects; never dump payloads.
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`\nBootstrap failed: ${msg}`);
  process.exit(1);
});
