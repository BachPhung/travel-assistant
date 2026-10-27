import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skyOf, toClimate, toForecast } from '../tools/weather.ts';

const tampere = { name: 'Tampere', country: 'Finland', latitude: 61.5, longitude: 23.8 };

await test('skyOf names WMO codes and survives unknown or missing ones', () => {
  assert.equal(skyOf(0), 'clear sky');
  assert.equal(skyOf(63), 'rain');
  assert.equal(skyOf(42), 'unknown');
  assert.equal(skyOf(null), null);
});

await test('toForecast keeps one row per day with the place it found', () => {
  const f = toForecast(tampere, {
    current: { temperature_2m: -3.26, weather_code: 71 },
    daily: {
      time: ['2026-12-01', '2026-12-02'],
      temperature_2m_max: [-1, null],
      temperature_2m_min: [-6, -8],
      precipitation_probability_max: [80, 10],
      precipitation_sum: [4.2, 0],
      weather_code: [73, 3],
    },
  });
  assert.equal(f.place, 'Tampere');
  assert.deepEqual(f.now, { temperatureC: -3.3, sky: 'light snow' });
  assert.deepEqual(f.days[0], {
    date: '2026-12-01',
    highC: -1,
    lowC: -6,
    rainChancePct: 80,
    rainMm: 4.2,
    sky: 'snow',
  });
  assert.equal(f.days[1]?.highC, null);
});

await test('toClimate averages one month over the years, rain per year', () => {
  const c = toClimate(tampere, 'December', '2024-2025', {
    // two Decembers (2 days each) and a January day that must be ignored
    time: ['2024-12-01', '2024-12-02', '2025-01-01', '2025-12-01', '2025-12-02'],
    temperature_2m_mean: [-2, -4, -10, 0, null],
    precipitation_sum: [3, 0.5, 9, 2, 2],
  });
  assert.equal(c.avgDailyMeanC, -2);
  assert.equal(c.coldestDailyMeanC, -4);
  assert.equal(c.warmestDailyMeanC, 0);
  assert.equal(c.avgMonthlyRainMm, 3.8); // (3.5 + 4) / 2 = 3.75, rounded to 0.1
  assert.equal(c.avgRainyDays, 1.5); // 2024: one day ≥ 1 mm, 2025: two
});

await test('toClimate refuses a month without data', () => {
  assert.throws(() =>
    toClimate(tampere, 'July', '2025-2025', {
      time: ['2025-12-01'],
      temperature_2m_mean: [1],
      precipitation_sum: [0],
    }),
  );
});
