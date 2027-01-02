// The worker never reaches the database: nothing it loads may import it or the app's settings.
// A file of its own, so that no other test has loaded these modules already.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    return /\/src\/(db|env)\.ts$/.test(resolved.url)
      ? { url: 'data:text/javascript,throw new Error("forbidden import")', shortCircuit: true }
      : resolved;
  },
});

await test('the run modules load without the database or the app settings', async () => {
  await assert.rejects(import('../db.ts'), /forbidden import/);
  await assert.rejects(import('../env.ts'), /forbidden import/);
  await assert.doesNotReject(import('../restaurants/search.ts'));
  await assert.doesNotReject(import('../restaurants/search-queries.ts'));
  await assert.doesNotReject(import('../restaurants/search-answer.ts'));
  await assert.doesNotReject(import('../restaurants/inbox.ts'));
  await assert.doesNotReject(import('../restaurants/spending.ts'));
  await assert.doesNotReject(import('../restaurants/find-run.ts'));
  await assert.doesNotReject(import('../restaurants/place-match.ts'));
  await assert.doesNotReject(import('../restaurants/video-match.ts'));
  await assert.doesNotReject(import('../restaurants/score.ts'));
  await assert.doesNotReject(import('../restaurants/provider.ts'));
  await assert.doesNotReject(import('../restaurants/evidence.ts'));
  await assert.doesNotReject(import('../restaurants/video.ts'));
  await assert.doesNotReject(import('../restaurants/warnings.ts'));
  await assert.doesNotReject(import('../restaurants/evidence-store.ts'));
  await assert.doesNotReject(import('../restaurants/evidence-run.ts'));
  await assert.doesNotReject(import('../restaurants/evidence-report.ts'));
});
