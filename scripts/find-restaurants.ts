// npm run restaurants:find -- --city <key> [--places <file.jsonl>] [--resume]
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';

import { parseNamedPlaces, runFind, type FindResult } from '../src/restaurants/find-run.ts';
import {
  monthSpendUsd,
  openInbox,
  readSettings,
  runCostUsd,
  type Inbox,
} from '../src/restaurants/inbox.ts';

const INBOX_DIR = 'data/restaurant-inbox';
const USAGE = 'Usage: restaurants:find -- --city <key> [--places <file.jsonl>] [--resume]';
const EXIT_CODES = { done: 0, failed: 1, stopped: 2, blocked: 2 } as const;

async function report(result: FindResult, inbox: Inbox): Promise<void> {
  const ledger = await inbox.readLedger();
  const why = result.reason ? `: ${result.reason}` : '';
  console.log(`Run ${result.state}${why}`);
  for (const name of result.kept) console.log(`  kept: ${name}`);
  for (const { name, reason } of result.leftOut) console.log(`  left out: ${name} (${reason})`);
  const run = result.runId ? runCostUsd(ledger, result.runId) : 0;
  const month = monthSpendUsd(ledger, new Date());
  console.log(`Cost of this run $${run.toFixed(3)}, spent this month $${month.toFixed(3)}`);
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      city: { type: 'string' },
      places: { type: 'string' },
      resume: { type: 'boolean', default: false },
    },
  });
  const { city, places: placesFile, resume } = values;
  if (!city) throw new Error(USAGE);
  // A resume sends what the stopped run planned; a list given now would be ignored silently
  if (resume && placesFile)
    throw new Error('--resume continues the stopped run: leave --places out.');
  // A key of its own, so that its spend limit can be set on its own
  const apiKey = process.env.RESTAURANT_SEARCH_API_KEY;
  if (!apiKey) throw new Error('RESTAURANT_SEARCH_API_KEY is not set, so nothing was sent.');
  const places = placesFile ? parseNamedPlaces(await readFile(placesFile, 'utf8'), city) : null;
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  const inbox = openInbox(INBOX_DIR);
  const result = await runFind<Anthropic.ContentBlock>(
    { city, places, resume },
    {
      send: (body) => client.messages.stream(body).finalMessage(),
      inbox,
      now: () => new Date(),
      settings: readSettings(process.env),
    },
  );
  await report(result, inbox);
  return EXIT_CODES[result.state];
}

try {
  process.exitCode = await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
