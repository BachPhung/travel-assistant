import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

let rows: { thread_id: string; title: string; updated_at: Date }[] = [];
const query = mock.fn((_sql: string, _params: unknown[]) => Promise.resolve({ rows }));

mock.module('../db.ts', { namedExports: { pool: { query }, POOL_TIMEOUTS: {} } });

const { listThreads, titleFrom, touchThread } = await import('../threads.ts');

beforeEach(() => {
  rows = [];
  query.mock.resetCalls();
});

await test('a title collapses whitespace and newlines and trims the ends', () => {
  assert.equal(
    titleFrom('  Is the Louvre\n open \t on   Tuesday?  '),
    'Is the Louvre open on Tuesday?',
  );
});

await test('a title of up to 80 characters is kept whole', () => {
  const eighty = 'a'.repeat(39) + ' ' + 'b'.repeat(40);
  assert.equal(titleFrom(eighty), eighty);
});

await test('whitespace is collapsed before the length is measured', () => {
  const question = 'Where can I rent a bike in Hoi An?\n\n\n' + ' '.repeat(60) + 'Cheap please.';
  assert.equal(titleFrom(question), 'Where can I rent a bike in Hoi An? Cheap please.');
});

await test('a long title is cut at the last word boundary past character 40, with an ellipsis', () => {
  assert.equal(
    titleFrom(
      'Which street food stalls near the Old Quarter in Hanoi stay open late enough for dinner after a concert?',
    ),
    'Which street food stalls near the Old Quarter in Hanoi stay open late enough…',
  );
});

await test('a long title with no space past character 40 is cut hard at 80', () => {
  const question = 'Thoughts on https://maps.example.com/' + 'x'.repeat(80);
  const title = titleFrom(question);
  assert.equal(title, question.slice(0, 80) + '…');
  assert.equal(title.length, 81);
});

await test('a title is never longer than 80 characters plus the ellipsis', () => {
  for (const question of ['word '.repeat(40), 'x'.repeat(500), 'ab '.repeat(100)]) {
    assert.ok(titleFrom(question).length <= 81, question);
  }
});

await test('touching a thread records the user, the thread and the title of the question', async () => {
  await touchThread('user-1', 'thread-9', '  Best   pho\nin Hanoi?');
  assert.deepEqual(query.mock.calls[0]?.arguments[1], ['user-1', 'thread-9', 'Best pho in Hanoi?']);
});

await test('a later question keeps the first title and only moves the update time', async () => {
  await touchThread('user-1', 'thread-9', 'Second question');
  const sql = query.mock.calls[0]?.arguments[0];
  assert.ok(sql);
  const onConflict = /ON CONFLICT \(user_id, thread_id\)([\s\S]*)$/.exec(sql)?.[1];
  assert.ok(onConflict);
  assert.match(onConflict, /DO UPDATE SET updated_at = now\(\)/);
  assert.doesNotMatch(onConflict, /title/);
});

await test("the list asks for the user's own 50 most recently updated threads, newest first", async () => {
  await listThreads('user-1');
  const call = query.mock.calls[0];
  assert.ok(call);
  const [sql, params] = call.arguments;
  assert.deepEqual(params, ['user-1', 50]);
  assert.match(sql, /WHERE user_id = \$1/);
  assert.match(sql, /ORDER BY updated_at DESC/);
  assert.match(sql, /LIMIT \$2/);
});

await test('listed threads keep the database order and carry ISO update times', async () => {
  rows = [
    { thread_id: 't2', title: 'Newer', updated_at: new Date('2026-10-27T09:30:00.000Z') },
    { thread_id: 't1', title: 'Older', updated_at: new Date('2026-10-20T18:00:00.000Z') },
  ];
  assert.deepEqual(await listThreads('user-1'), [
    { threadId: 't2', title: 'Newer', updatedAt: '2026-10-27T09:30:00.000Z' },
    { threadId: 't1', title: 'Older', updatedAt: '2026-10-20T18:00:00.000Z' },
  ]);
});
