// npm run restaurants:find -- --city <key> [--places <file.jsonl>] [--resume]
// Searches need RESTAURANT_SEARCH_API_KEY. Evidence needs GOOGLE_MAPS_API_KEY, YOUTUBE_API_KEY and
// GEMINI_API_KEY; a source whose key is not set is marked unavailable and nothing is sent to it.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';

import {
  findListings,
  findVideos,
  videoComments,
  videoDetails,
} from '../src/restaurants/evidence.ts';
import type { Sources } from '../src/restaurants/evidence-run.ts';
import { openEvidenceStore } from '../src/restaurants/evidence-store.ts';
import { parseNamedPlaces, runFind, type FindResult } from '../src/restaurants/find-run.ts';
import { openInbox, type Inbox } from '../src/restaurants/inbox.ts';
import { LIVE_TRANSPORT } from '../src/restaurants/provider.ts';
import { monthSpendUsd, readSettings, runCostUsd } from '../src/restaurants/spending.ts';
import { readVideo } from '../src/restaurants/video.ts';

const INBOX_DIR = 'data/restaurant-inbox';
const USAGE = 'Usage: restaurants:find -- --city <key> [--places <file.jsonl>] [--resume]';
const EXIT_CODES = { done: 0, failed: 1, stopped: 2, blocked: 2 } as const;
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/** The outside sources with their keys bound. A key that is not set leaves its source out. */
function sourcesFrom(env: NodeJS.ProcessEnv, client: Anthropic): Sources {
  const { GOOGLE_MAPS_API_KEY: google, YOUTUBE_API_KEY: youtube, GEMINI_API_KEY: gemini } = env;
  const model = env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  return {
    findListings: google ? (place) => findListings(place, google, LIVE_TRANSPORT) : null,
    youtube: youtube
      ? {
          findVideos: (place, now) => findVideos(place, now, youtube, LIVE_TRANSPORT),
          videoDetails: (videoId) => videoDetails(videoId, youtube, LIVE_TRANSPORT),
          videoComments: (videoId) => videoComments(videoId, youtube, LIVE_TRANSPORT),
        }
      : null,
    readVideo: gemini
      ? (place, video) => readVideo(place, video, { key: gemini, model }, LIVE_TRANSPORT)
      : null,
    sendWarnings: (body) => client.messages.create(body),
  };
}

async function report(result: FindResult, inbox: Inbox): Promise<void> {
  const ledger = await inbox.readLedger();
  const why = result.reason ? `: ${result.reason}` : '';
  console.log(`Run ${result.state}${why}`);
  for (const name of result.kept) console.log(`  kept: ${name}`);
  for (const { name, reason } of result.leftOut) console.log(`  left out: ${name} (${reason})`);
  for (const { name, lines } of result.evidence) {
    console.log(`\n${name}`);
    for (const line of lines) console.log(`  ${line}`);
  }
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
      evidence: openEvidenceStore(INBOX_DIR),
      sources: sourcesFrom(process.env, client),
      now: () => new Date(),
      settings: readSettings(process.env),
      warn: (message) => console.warn(message),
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
