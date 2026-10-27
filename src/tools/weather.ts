import { tool } from '@langchain/core/tools';
import { z } from 'zod';

// Live weather from Open-Meteo (free, no key). Each tool returns JSON for the model, and a failed
// lookup comes back as { error } so the model can say the live weather is unavailable.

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

const ARCHIVE_FIRST_YEAR = 1940; // the archive starts here
const CLIMATE_YEARS = 10;
const MAX_FORECAST_DAYS = 16; // the forecast API's limit
const RAINY_DAY_MM = 1; // a day with at least this much rain counts as rainy
const LOOKUP_TIMEOUT_MS = 5_000; // per lookup: place and data together
const FORECAST_TTL_MS = 30 * 60_000;

// WMO weather interpretation codes, as Open-Meteo documents them
const SKY: Record<number, string> = {
  0: 'clear sky',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'freezing fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  56: 'freezing drizzle',
  57: 'freezing drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  66: 'freezing rain',
  67: 'freezing rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light showers',
  81: 'showers',
  82: 'violent showers',
  85: 'snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorm',
  96: 'thunderstorm with hail',
  99: 'thunderstorm with heavy hail',
};
export const skyOf = (code: number | null) => (code === null ? null : (SKY[code] ?? 'unknown'));

const round1 = (n: number) => Math.round(n * 10) / 10;
const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

const Place = z.object({
  name: z.string(),
  country: z.string().optional(),
  latitude: z.number(),
  longitude: z.number(),
});
type Place = z.infer<typeof Place>;

const GeocodeResponse = z.object({ results: z.array(Place).optional() });

const ForecastResponse = z.object({
  current: z.object({ temperature_2m: z.number(), weather_code: z.number() }).optional(),
  daily: z.object({
    time: z.array(z.string()),
    temperature_2m_max: z.array(z.number().nullable()),
    temperature_2m_min: z.array(z.number().nullable()),
    precipitation_probability_max: z.array(z.number().nullable()),
    precipitation_sum: z.array(z.number().nullable()),
    weather_code: z.array(z.number().nullable()),
  }),
});

const ArchiveResponse = z.object({
  daily: z.object({
    time: z.array(z.string()),
    temperature_2m_mean: z.array(z.number().nullable()),
    precipitation_sum: z.array(z.number().nullable()),
  }),
});

async function getJson(url: URL, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const reason = z.object({ reason: z.string() }).safeParse(body);
    throw new Error(
      `Open-Meteo HTTP ${res.status}${reason.success ? `: ${reason.data.reason}` : ''}`,
    );
  }
  return body;
}

/** The first place with that name, in that country when one is given */
async function findPlace(signal: AbortSignal, city: string, country?: string): Promise<Place> {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', city);
  url.searchParams.set('count', '10');
  url.searchParams.set('language', 'en');
  const { results = [] } = GeocodeResponse.parse(await getJson(url, signal));
  const wanted = country?.toLowerCase();
  const place = wanted ? results.find((p) => p.country?.toLowerCase() === wanted) : results.at(0);
  if (!place) throw new Error(`Place not found: "${city}"${country ? ` in ${country}` : ''}`);
  return place;
}

const placeFields = (p: Place) => ({ place: p.name, country: p.country });

// Forecasts change: cached briefly. Climate over past years does not: cached until restart.
// Keys come from the model, so each cache keeps at most CACHE_MAX entries, oldest out first.
const CACHE_MAX = 500;
const forecastCache = new Map<string, { at: number; value: Forecast }>();
const climateCache = new Map<string, Climate>();
function remember<V>(cache: Map<string, V>, key: string, value: V) {
  cache.delete(key);
  cache.set(key, value);
  const oldest = cache.keys().next();
  if (cache.size > CACHE_MAX && !oldest.done) cache.delete(oldest.value);
}

/** One deadline for a whole lookup (place + data), cut short when the request is aborted */
const lookupSignal = (parent?: AbortSignal) =>
  parent
    ? AbortSignal.any([parent, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)])
    : AbortSignal.timeout(LOOKUP_TIMEOUT_MS);

const PlaceInput = {
  city: z.string().min(1).describe('City or place name, e.g. "Tampere", "Long Xuyen", "Da Nang"'),
  country: z
    .string()
    .optional()
    .describe('Country in English, to pick the right place when the name is ambiguous'),
};

export const ForecastInput = z.object({
  ...PlaceInput,
  days: z
    .number()
    .int()
    .min(1)
    .max(MAX_FORECAST_DAYS)
    .optional()
    .describe('Days to forecast starting today, 1-16. Defaults to 7.'),
});

export type Forecast = ReturnType<typeof toForecast>;

export function toForecast(place: Place, data: z.infer<typeof ForecastResponse>) {
  const d = data.daily;
  return {
    ...placeFields(place),
    source: 'Open-Meteo forecast',
    now: data.current
      ? { temperatureC: round1(data.current.temperature_2m), sky: skyOf(data.current.weather_code) }
      : null,
    days: d.time.map((date, i) => ({
      date,
      highC: d.temperature_2m_max[i] ?? null,
      lowC: d.temperature_2m_min[i] ?? null,
      rainChancePct: d.precipitation_probability_max[i] ?? null,
      rainMm: d.precipitation_sum[i] ?? null,
      sky: skyOf(d.weather_code[i] ?? null),
    })),
  };
}

export async function getForecast(
  input: z.infer<typeof ForecastInput>,
  parent?: AbortSignal,
): Promise<Forecast> {
  const days = input.days ?? 7;
  const key = `${input.city.toLowerCase()}|${input.country?.toLowerCase() ?? ''}|${days}`;
  const hit = forecastCache.get(key);
  if (hit && Date.now() - hit.at < FORECAST_TTL_MS) return hit.value;

  const signal = lookupSignal(parent);
  const place = await findPlace(signal, input.city, input.country);
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(place.latitude));
  url.searchParams.set('longitude', String(place.longitude));
  url.searchParams.set('current', 'temperature_2m,weather_code');
  url.searchParams.set(
    'daily',
    'temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,weather_code',
  );
  url.searchParams.set('forecast_days', String(days));
  url.searchParams.set('timezone', 'auto');
  const value = toForecast(place, ForecastResponse.parse(await getJson(url, signal)));
  remember(forecastCache, key, { at: Date.now(), value });
  return value;
}

export const ClimateInput = z.object({
  ...PlaceInput,
  month: z.enum(MONTHS).describe('Calendar month in English, e.g. "December"'),
});

export type Climate = ReturnType<typeof toClimate>;

/** Daily rows of the whole archive range → the averages for one calendar month */
export function toClimate(
  place: Place,
  month: (typeof MONTHS)[number],
  years: string,
  daily: z.infer<typeof ArchiveResponse>['daily'],
) {
  const monthNumber = MONTHS.indexOf(month) + 1;
  const temps: number[] = [];
  const rainByYear = new Map<string, { mm: number; rainyDays: number }>();
  daily.time.forEach((date, i) => {
    if (Number(date.slice(5, 7)) !== monthNumber) return;
    const t = daily.temperature_2m_mean[i];
    if (t !== null && t !== undefined) temps.push(t);
    const rain = daily.precipitation_sum[i];
    if (rain === null || rain === undefined) return;
    const year = date.slice(0, 4);
    const sofar = rainByYear.get(year) ?? { mm: 0, rainyDays: 0 };
    rainByYear.set(year, {
      mm: sofar.mm + rain,
      rainyDays: sofar.rainyDays + (rain >= RAINY_DAY_MM ? 1 : 0),
    });
  });
  if (temps.length === 0) throw new Error(`No climate data for ${month} in ${place.name}`);
  const yearly = [...rainByYear.values()];
  return {
    ...placeFields(place),
    source: 'Open-Meteo historical weather',
    month,
    years,
    avgDailyMeanC: round1(average(temps)),
    coldestDailyMeanC: round1(Math.min(...temps)),
    warmestDailyMeanC: round1(Math.max(...temps)),
    avgMonthlyRainMm: yearly.length ? round1(average(yearly.map((y) => y.mm))) : null,
    avgRainyDays: yearly.length ? round1(average(yearly.map((y) => y.rainyDays))) : null,
  };
}

export async function getMonthlyClimate(
  input: z.infer<typeof ClimateInput>,
  parent?: AbortSignal,
): Promise<Climate> {
  const endYear = new Date().getUTCFullYear() - 1; // the last complete year
  const startYear = Math.max(endYear - CLIMATE_YEARS + 1, ARCHIVE_FIRST_YEAR);
  const years = `${startYear}-${endYear}`;
  const key = `${input.city.toLowerCase()}|${input.country?.toLowerCase() ?? ''}|${input.month}|${years}`;
  const hit = climateCache.get(key);
  if (hit) return hit;

  const signal = lookupSignal(parent);
  const place = await findPlace(signal, input.city, input.country);
  const url = new URL('https://archive-api.open-meteo.com/v1/archive');
  url.searchParams.set('latitude', String(place.latitude));
  url.searchParams.set('longitude', String(place.longitude));
  url.searchParams.set('start_date', `${startYear}-01-01`);
  url.searchParams.set('end_date', `${endYear}-12-31`);
  url.searchParams.set('daily', 'temperature_2m_mean,precipitation_sum');
  url.searchParams.set('timezone', 'auto');
  const { daily } = ArchiveResponse.parse(await getJson(url, signal));
  const value = toClimate(place, input.month, years, daily);
  remember(climateCache, key, value);
  return value;
}

/** The request's abort signal from a tool's config, which LangChain types loosely */
function signalOf(config: unknown): AbortSignal | undefined {
  if (typeof config !== 'object' || config === null || !('signal' in config)) return undefined;
  return config.signal instanceof AbortSignal ? config.signal : undefined;
}

/** A tool's failure is data for the model, not an exception that ends the answer */
async function asToolResult(run: () => Promise<unknown>, parent?: AbortSignal): Promise<string> {
  try {
    return JSON.stringify(await run());
  } catch (err) {
    if (parent?.aborted) throw err; // the request is over, not the weather service
    console.warn('weather tool failed', err);
    return JSON.stringify({ error: err instanceof Error ? err.message : String(err) });
  }
}

export const forecastTool = tool(
  (input, config) => asToolResult(() => getForecast(input, signalOf(config)), signalOf(config)),
  {
    name: 'get_weather_forecast',
    description:
      'Live weather now and the daily forecast for the next 1-16 days (high/low °C, chance of rain, rain mm, sky). Use for dates within 16 days from today.',
    schema: ForecastInput,
  },
);

export const climateTool = tool(
  (input, config) =>
    asToolResult(() => getMonthlyClimate(input, signalOf(config)), signalOf(config)),
  {
    name: 'get_monthly_climate',
    description:
      'What a calendar month is usually like, from the last 10 years: average temperature, coldest/warmest days, monthly rain and rainy days. Use for months beyond the 16-day forecast or "usually".',
    schema: ClimateInput,
  },
);

export const weatherTools = [forecastTool, climateTool];
