// The command itself: what it refuses before anything is sent
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const SCRIPT = fileURLToPath(new URL('../../scripts/find-restaurants.ts', import.meta.url));
const TSX = import.meta.resolve('tsx');
const run = promisify(execFile);
const folders: string[] = [];
after(() => Promise.all(folders.map((dir) => rm(dir, { recursive: true, force: true }))));

/** Runs the command in an empty folder, so that no .env and no inbox of the project is read */
async function command(args: readonly string[], env: Record<string, string> = {}) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'find-script-'));
  folders.push(cwd);
  const options = { cwd, env: { PATH: process.env.PATH ?? '', ...env } };
  const outcome = await run(process.execPath, ['--import', TSX, SCRIPT, ...args], options).then(
    ({ stderr }) => ({ code: 0, stderr }),
    (err: unknown) => {
      if (err instanceof Error && 'code' in err && 'stderr' in err) {
        return { code: Number(err.code), stderr: String(err.stderr) };
      }
      throw err;
    },
  );
  return { ...outcome, files: await readdir(cwd) };
}

await test('without its own key the command sends nothing and exits with 1', async () => {
  const { code, stderr, files } = await command(['--city', 'vietnam_hanoi']);
  assert.equal(code, 1);
  assert.match(stderr, /RESTAURANT_SEARCH_API_KEY is not set/);
  assert.deepEqual(files, []);
});

await test('a resume refuses a list of places instead of ignoring it', async () => {
  const args = ['--city', 'vietnam_hanoi', '--resume', '--places', 'places.jsonl'];
  const { code, stderr, files } = await command(args, { RESTAURANT_SEARCH_API_KEY: 'test-key' });
  assert.equal(code, 1);
  assert.match(stderr, /leave --places out/);
  assert.deepEqual(files, []);
});

await test('the command needs a city', async () => {
  const { code, stderr } = await command([]);
  assert.equal(code, 1);
  assert.match(stderr, /Usage/);
});
