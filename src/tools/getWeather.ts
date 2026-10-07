import { tool } from '@langchain/core/tools';
import { z } from 'zod';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** The archive API only holds data from 1940 onwards. */
const ARCHIVE_FIRST_YEAR = 1940;

const inputSchema = z
  .object({
    city: z
      .string()
      .describe('The city to get the weather for, e.g: New York, Tokyo, London, etc.'),
    month: z
      .enum(MONTHS)
      .describe('The month to get the weather for, e.g: January, February, March, etc.'),
    startYear: z
      .number()
      .int()
      .optional()
      .describe('First year of the historical range. Defaults to 10 years before endYear.'),
    endYear: z
      .number()
      .int()
      .optional()
      .describe(
        'Last year of the historical range. Only past data exists, so this defaults to the last complete year.',
      ),
  })
  .describe('Get the monthly average temperature for a city');

type Input = z.infer<typeof inputSchema>;

export type MonthlyAvgTempResult = {
  city: string;
  country?: string;
  latitude: number;
  longitude: number;
  month: number;
  years: string;
  avgTempC: number;
  minDailyMeanC: number;
  maxDailyMeanC: number;
  sampleDays: number;
};

export type GeoResult = {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
};

export type ArchiveResponse = {
  daily?: { time: string[]; temperature_2m_mean: (number | null)[] };
  error?: boolean;
  reason?: string;
};

const cache = new Map<string, MonthlyAvgTempResult>();
function writeToCache(key: string, result: MonthlyAvgTempResult) {
  cache.set(key, result);
}

function readFromCache(key: string): MonthlyAvgTempResult | undefined {
  return cache.get(key);
}

async function geoCode(city: string): Promise<GeoResult> {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', city);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', 'en');

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Geocoding error HTTP ${res.status}`);
  const data = (await res.json()) as { results?: GeoResult[] };
  const first = data.results?.[0];
  if (!first) throw new Error(`City not found: "${city}"`);
  return first;
}

export async function getMonthlyAvgTemp(input: Input): Promise<MonthlyAvgTempResult> {
  const { city, month } = input;
  const monthNumber = MONTHS.indexOf(month) + 1;
  const today = new Date();
  const currentYear = today.getFullYear();
  const endYear = Math.min(input.endYear ?? currentYear - 1, currentYear);
  const startYear = Math.max(input.startYear ?? endYear - 5, ARCHIVE_FIRST_YEAR);
  if (startYear > endYear) throw new Error('startYear phải nhỏ hơn hoặc bằng endYear');

  const key = `${city.toLowerCase()}|${month}|${startYear}-${endYear}`;
  const cached = readFromCache(key);
  if (cached) return cached;

  const geo = await geoCode(city);

  const url = new URL('https://archive-api.open-meteo.com/v1/archive');
  url.searchParams.set('latitude', String(geo.latitude));
  url.searchParams.set('longitude', String(geo.longitude));
  // The archive only covers days that have already happened, so never ask past today.
  const todayIso = today.toISOString().slice(0, 10);
  const requestedEnd = `${endYear}-12-31`;
  url.searchParams.set('start_date', `${startYear}-01-01`);
  url.searchParams.set('end_date', requestedEnd > todayIso ? todayIso : requestedEnd);
  url.searchParams.set('daily', 'temperature_2m_mean'); // only one variable to reduce "weight" of the call
  url.searchParams.set('timezone', 'auto');

  const res = await fetch(url);
  const data = (await res.json()) as ArchiveResponse;
  if (!res.ok || data.error || !data.daily) {
    throw new Error(`Archive API lỗi: ${data.reason ?? res.status}`);
  }

  const { time, temperature_2m_mean } = data.daily;
  const temps: number[] = [];
  time.forEach((date, i) => {
    const t = temperature_2m_mean[i];
    if (Number(date.slice(5, 7)) === monthNumber && t !== null) temps.push(t);
  });
  if (temps.length === 0) throw new Error('Không có dữ liệu cho tháng này');

  const round1 = (n: number) => Math.round(n * 10) / 10;
  const result: MonthlyAvgTempResult = {
    city: geo.name,
    country: geo.country,
    latitude: geo.latitude,
    longitude: geo.longitude,
    month: monthNumber,
    years: `${startYear}-${endYear}`,
    avgTempC: round1(temps.reduce((a, b) => a + b, 0) / temps.length),
    minDailyMeanC: round1(Math.min(...temps)),
    maxDailyMeanC: round1(Math.max(...temps)),
    sampleDays: temps.length,
  };

  writeToCache(key, result);
  return result;
}

export const monthlyAvgTempTool = tool(
  async (input: Input) => {
    try {
      return JSON.stringify(await getMonthlyAvgTemp(input));
    } catch (error) {
      // Return error as string to allow LLM to handle it
      return JSON.stringify({ error: (error as Error).message });
    }
  },
  {
    name: 'get_monthly_avg_temp',
    description: 'Get the monthly average temperature for a city',
    schema: inputSchema,
  },
);
