import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { climateTool, forecastTool } from '../tools/weather.ts';

const places = {
  results: [
    { name: 'Paris', country: 'United States', latitude: 33.66, longitude: -95.55 },
    { name: 'Paris', country: 'France', latitude: 48.85, longitude: 2.35 },
  ],
};
const forecastBody = {
  current: { temperature_2m: 12.34, weather_code: 3 },
  daily: {
    time: ['2026-10-27'],
    temperature_2m_max: [14],
    temperature_2m_min: [8],
    precipitation_probability_max: [40],
    precipitation_sum: [1.2],
    weather_code: [61],
  },
};
const archiveBody = {
  daily: { time: ['2025-12-01'], temperature_2m_mean: [4], precipitation_sum: [2] },
};

/** Answers Open-Meteo URLs by host; records every URL asked for */
function fakeOpenMeteo(answers: { geocode?: unknown; data?: unknown; status?: number }) {
  const urls: URL[] = [];
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    (input: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
      const url = new URL(input instanceof Request ? input.url : input);
      urls.push(url);
      const body = url.host.startsWith('geocoding') ? (answers.geocode ?? places) : answers.data;
      return Promise.resolve(Response.json(body, { status: answers.status ?? 200 }));
    },
  );
  return { urls, restore: () => fetchMock.mock.restore() };
}

const parseOutput = async (pending: Promise<unknown>) => {
  const out = await pending;
  assert.equal(typeof out, 'string');
  const parsed: unknown = JSON.parse(String(out));
  return parsed;
};

await test('the forecast uses the place in the asked country, 7 days by default', async () => {
  const api = fakeOpenMeteo({ data: forecastBody });
  try {
    const out = await parseOutput(forecastTool.invoke({ city: 'Paris', country: 'france' }));
    assert.deepEqual(out, {
      place: 'Paris',
      country: 'France',
      source: 'Open-Meteo forecast',
      now: { temperatureC: 12.3, sky: 'overcast' },
      days: [
        {
          date: '2026-10-27',
          highC: 14,
          lowC: 8,
          rainChancePct: 40,
          rainMm: 1.2,
          sky: 'light rain',
        },
      ],
    });
    const data = api.urls.find((u) => u.host === 'api.open-meteo.com');
    assert.equal(data?.searchParams.get('latitude'), '48.85');
    assert.equal(data?.searchParams.get('forecast_days'), '7');
  } finally {
    api.restore();
  }
});

await test('a forecast is reused for the same place and range instead of asked again', async () => {
  const api = fakeOpenMeteo({ data: forecastBody });
  try {
    await parseOutput(forecastTool.invoke({ city: 'Lyon', days: 3 }));
    const asked = api.urls.length;
    await parseOutput(forecastTool.invoke({ city: 'LYON', days: 3 }));
    assert.equal(api.urls.length, asked);
    await parseOutput(forecastTool.invoke({ city: 'Lyon', days: 4 }));
    assert.ok(api.urls.length > asked, 'another range is a new lookup');
  } finally {
    api.restore();
  }
});

await test('an unknown place comes back to the model as an error, not an exception', async () => {
  const api = fakeOpenMeteo({ geocode: {}, data: forecastBody });
  try {
    const out = await parseOutput(forecastTool.invoke({ city: 'Nowhere', country: 'Atlantis' }));
    assert.deepEqual(out, { error: 'Place not found: "Nowhere" in Atlantis' });
  } finally {
    api.restore();
  }
});

await test('an Open-Meteo HTTP error comes back as an error with its reason', async () => {
  const api = fakeOpenMeteo({ geocode: { reason: 'Rate limited' }, status: 429 });
  try {
    const out = await parseOutput(climateTool.invoke({ city: 'Oslo', month: 'March' }));
    assert.deepEqual(out, { error: 'Open-Meteo HTTP 429: Rate limited' });
  } finally {
    api.restore();
  }
});

await test('the monthly climate covers the last 10 complete years', async () => {
  const api = fakeOpenMeteo({ data: archiveBody });
  try {
    const out = await parseOutput(
      climateTool.invoke({
        city: 'Paris',
        country: 'France',
        month: 'December',
      }),
    );
    const lastYear = new Date().getUTCFullYear() - 1;
    const archive = api.urls.find((u) => u.host === 'archive-api.open-meteo.com');
    assert.equal(archive?.searchParams.get('start_date'), `${lastYear - 9}-01-01`);
    assert.equal(archive?.searchParams.get('end_date'), `${lastYear}-12-31`);
    assert.ok(out && typeof out === 'object' && 'years' in out);
    assert.equal(out.years, `${lastYear - 9}-${lastYear}`);
  } finally {
    api.restore();
  }
});

await test('a lookup for a request that is already over rejects instead of answering', async () => {
  const api = fakeOpenMeteo({ data: forecastBody });
  try {
    await assert.rejects(forecastTool.invoke({ city: 'Hue' }, { signal: AbortSignal.abort() }));
  } finally {
    api.restore();
  }
});
