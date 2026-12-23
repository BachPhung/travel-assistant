import { inspect } from 'node:util';
import { beforeEach, mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';

const DATABASE_URL = 'postgres://app:secret@db.internal:5433/travel?sslmode=require';

let failing: { connect?: Error; up?: Error; unlock?: Error } = {};
let steps: string[] = [];
const clientOptions: unknown[] = [];
const migrateOptions: unknown[] = [];

class FakeClient {
  constructor(options: unknown) {
    clientOptions.push(options);
  }
  connect() {
    steps.push('connect');
    return failing.connect ? Promise.reject(failing.connect) : Promise.resolve();
  }
  query(sql: string, params: unknown[]) {
    const step = /pg_advisory_unlock/.test(sql) ? 'unlock' : 'lock';
    steps.push(`${step}:${String(params[0])}`);
    return step === 'unlock' && failing.unlock
      ? Promise.reject(failing.unlock)
      : Promise.resolve({ rows: [] });
  }
  end() {
    steps.push('end');
    return Promise.resolve();
  }
}

const getInstance = (_isModule: boolean, options: unknown) => {
  migrateOptions.push(options);
  return {
    up: () => {
      steps.push('up');
      return failing.up ? Promise.reject(failing.up) : Promise.resolve();
    },
  };
};

mock.module('pg', { defaultExport: { Client: FakeClient } });
mock.module('db-migrate', { defaultExport: { getInstance } });
mock.module('../env.ts', { namedExports: { env: { DATABASE_URL } } });

const { ADVISORY_LOCK_ID, connectionOptionsFrom, runMigrations } = await import('../migrate.ts');

const lock = `lock:${ADVISORY_LOCK_ID}`;
const unlock = `unlock:${ADVISORY_LOCK_ID}`;

const silenceConsole = (t: TestContext) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
};

beforeEach(() => {
  failing = {};
  steps = [];
  clientOptions.length = 0;
  migrateOptions.length = 0;
});

await test('a database URL is split into decoded connection fields', () => {
  assert.deepEqual(
    connectionOptionsFrom('postgres://app%40corp:p%40ss%2Fw0rd@db.example.com:6543/travel_db'),
    {
      host: 'db.example.com',
      port: 6543,
      database: 'travel_db',
      user: 'app@corp',
      password: 'p@ss/w0rd',
      ssl: false,
    },
  );
});

await test('the port defaults to 5432', () => {
  assert.equal(connectionOptionsFrom('postgres://app:pw@localhost/travel').port, 5432);
});

await test('sslmode verify-full and verify-ca check the server certificate', () => {
  for (const mode of ['verify-full', 'verify-ca']) {
    assert.deepEqual(connectionOptionsFrom(`postgres://a:b@h/d?sslmode=${mode}`).ssl, {
      rejectUnauthorized: true,
    });
  }
});

await test('sslmode require and prefer encrypt without checking the certificate', () => {
  for (const mode of ['require', 'prefer']) {
    assert.deepEqual(connectionOptionsFrom(`postgres://a:b@h/d?sslmode=${mode}`).ssl, {
      rejectUnauthorized: false,
    });
  }
});

await test('sslmode disable or no sslmode means no TLS', () => {
  assert.equal(connectionOptionsFrom('postgres://a:b@h/d?sslmode=disable').ssl, false);
  assert.equal(connectionOptionsFrom('postgres://a:b@h/d').ssl, false);
});

await test('migrations run under the advisory lock, which is released before closing', async (t) => {
  silenceConsole(t);
  await runMigrations();
  assert.deepEqual(steps, ['connect', lock, 'up', unlock, 'end']);
});

await test('migrations connect and run with the fields from DATABASE_URL', async (t) => {
  silenceConsole(t);
  await runMigrations();
  const connection = connectionOptionsFrom(DATABASE_URL);
  assert.deepEqual(clientOptions, [connection]);
  assert.deepEqual(migrateOptions, [
    {
      config: { 'sql-file': true, dynamic: { driver: 'pg', ...connection } },
      env: 'dynamic',
    },
  ]);
});

await test('a failed migration is rethrown after the lock is released and the connection closed', async (t) => {
  silenceConsole(t);
  const failure = new Error('syntax error in 0005');
  failing = { up: failure };
  await assert.rejects(runMigrations(), (err) => err === failure);
  assert.deepEqual(steps, ['connect', lock, 'up', unlock, 'end']);
});

await test('a failed connection is rethrown without unlocking, and the client is still closed', async (t) => {
  silenceConsole(t);
  const failure = new Error('ECONNREFUSED');
  failing = { connect: failure };
  await assert.rejects(runMigrations(), (err) => err === failure);
  assert.deepEqual(steps, ['connect', 'end']);
});

await test('a failed unlock still closes the connection and does not fail a successful run', async (t) => {
  silenceConsole(t);
  failing = { unlock: new Error('connection reset') };
  await runMigrations();
  assert.deepEqual(steps, ['connect', lock, 'up', unlock, 'end']);
});

await test('a malformed address is refused without repeating it, password included', () => {
  assert.throws(
    () => connectionOptionsFrom("psql 'postgresql://app:hunter2@db/travel'"),
    (err: unknown) => err instanceof Error && !/hunter2/.test(inspect(err)),
  );
});
