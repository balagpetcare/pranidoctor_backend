/**
 * Wait for infrastructure before migrations / dev server.
 * PostgreSQL must answer `SELECT 1`: its port already opens while it is still starting or recovering
 * (SQLSTATE 57P03). Redis and MinIO are checked by TCP port.
 * Default: PostgreSQL only (no Docker required).
 * Override: WAIT_FOR=postgres,redis,minio
 */
import { createConnection } from 'net';

import pg from 'pg';

import { loadEnvironment } from '../src/shared/config/load-env.js';
import { resolveDatabaseUrl, resolveMinioUrl, resolveRedisUrl } from '../src/shared/config/env.resolver.js';

loadEnvironment();

interface WaitTarget {
  name: string;
  host: string;
  port: number;
  /** PostgreSQL only: ask the database itself instead of the port. */
  databaseUrl?: string;
}

/** `retry`: not up yet, ask again. `fatal`: waiting cannot help (password, database name, ...). */
type Probe = { state: 'ready' } | { state: 'retry' | 'fatal'; reason: string };

const RETRYABLE_CODES = new Set([
  '57P03', // the database system is starting up / shutting down / in recovery
  '57P01', // terminated by an administrator (restart)
  '57P02', // crash shutdown
  '53300', // too many connections
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
]);

function parseHostPort(url: string, defaultPort: number): { host: string; port: number } {
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname || 'localhost',
      port: parsed.port ? Number(parsed.port) : defaultPort,
    };
  } catch {
    return { host: 'localhost', port: defaultPort };
  }
}

function getTargets(): WaitTarget[] {
  const waitFor = (process.env['WAIT_FOR'] ?? 'postgres')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const targets: WaitTarget[] = [];

  if (waitFor.includes('postgres') || waitFor.includes('db')) {
    const databaseUrl = resolveDatabaseUrl();
    const db = parseHostPort(databaseUrl, 5432);
    targets.push({ name: 'postgres', host: db.host, port: db.port, databaseUrl });
  }

  if (waitFor.includes('redis')) {
    const redis = parseHostPort(resolveRedisUrl(), 6379);
    targets.push({ name: 'redis', host: redis.host, port: redis.port });
  }

  if (waitFor.includes('minio') || waitFor.includes('storage')) {
    const minio = parseHostPort(resolveMinioUrl(), 9000);
    targets.push({ name: 'minio', host: minio.host, port: minio.port });
  }

  return targets;
}

function waitForPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);

    socket.on('connect', () => {
      clearTimeout(timer);
      socket.end();
      resolve(true);
    });

    socket.on('error', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(false);
    });
  });
}

async function probeDatabase(databaseUrl: string): Promise<Probe> {
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  // A connection dropped between two awaits is reported here; without a listener it ends the process.
  client.on('error', () => undefined);

  try {
    await client.connect();
    await client.query('SELECT 1');
    return { state: 'ready' };
  } catch (error) {
    // `localhost` can fail on IPv4 and IPv6 at once; Node then wraps both in an AggregateError.
    const inner = error instanceof AggregateError ? (error.errors[0] as unknown) : error;
    const code = (inner as { code?: string } | undefined)?.code;
    const message = inner instanceof Error ? inner.message : String(inner);
    const reason = code ? `${code}: ${message}` : message;
    const retry = code ? RETRYABLE_CODES.has(code) : /timeout|terminated/i.test(message);
    return { state: retry ? 'retry' : 'fatal', reason };
  } finally {
    // Not awaited: closing a half-open connection must not hold up the next attempt.
    void client.end().catch(() => undefined);
  }
}

async function probe(target: WaitTarget): Promise<Probe> {
  if (target.databaseUrl) return probeDatabase(target.databaseUrl);
  return (await waitForPort(target.host, target.port, 2000))
    ? { state: 'ready' }
    : { state: 'retry', reason: 'port closed' };
}

async function waitForService(
  target: WaitTarget,
  maxAttempts: number,
  delayMs: number
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = await probe(target);
    if (result.state === 'ready') {
      console.log(`✓ ${target.name} ready (${target.host}:${target.port})`);
      return;
    }

    if (result.state === 'fatal') {
      throw new Error(`${target.name} refused (${target.host}:${target.port}): ${result.reason}`);
    }

    if (attempt === maxAttempts) {
      throw new Error(
        `${target.name} not ready after ${maxAttempts} attempts (${target.host}:${target.port}): ${result.reason}`
      );
    }

    console.log(
      `  waiting for ${target.name} (${target.host}:${target.port}) attempt ${attempt}/${maxAttempts}: ${result.reason}`
    );
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

async function main(): Promise<void> {
  const maxAttempts = Number(process.env['WAIT_MAX_ATTEMPTS'] ?? 30);
  const delayMs = Number(process.env['WAIT_DELAY_MS'] ?? 2000);
  const targets = getTargets();

  if (targets.length === 0) {
    console.log('No services to wait for (WAIT_FOR empty).');
    return;
  }

  console.log(
    `Waiting for: ${targets.map((t) => t.name).join(', ')} (set WAIT_FOR=postgres,redis,minio to extend)`
  );

  for (const target of targets) {
    await waitForService(target, maxAttempts, delayMs);
  }

  console.log('All requested services are ready.');
}

main().catch((error) => {
  console.error('Service wait failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
