// Which searches a run makes: how many, in which city, and with which words
// (specs/features/restaurant-curation.md). The worker writes the queries, not the model.

export function searchShares(listedCount: number) {
  if (listedCount < 5) return { newPlaces: 8, refresh: 0 };
  if (listedCount < 20) return { newPlaces: 5, refresh: 3 };
  return { newPlaces: 2, refresh: 6 };
}

const CITY_NAMES: ReadonlyMap<string, string> = new Map([
  ['vietnam_hanoi', 'Hà Nội'],
  ['vietnam_ho-chi-minh-city', 'Thành phố Hồ Chí Minh'],
  ['vietnam_da-nang', 'Đà Nẵng'],
  ['vietnam_ha-giang', 'Hà Giang'],
  ['vietnam_long-xuyen', 'Long Xuyên'],
]);

export const isCatalogCity = (city: string) => CITY_NAMES.has(city);

export function cityName(city: string): string {
  const name = CITY_NAMES.get(city);
  if (!name) throw new Error(`unknown city: ${city}`);
  return name;
}

const vietnamMonth = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: 'numeric',
});

export function newPlaceQueries(name: string, today: Date, howMany: number): string[] {
  const parts = vietnamMonth.formatToParts(today);
  const part = (type: 'year' | 'month') => parts.find((p) => p.type === type)?.value ?? '';
  const year = part('year');
  const month = `${Number(part('month'))}/${year}`;
  return [
    `quán ăn mới mở ${name} tháng ${month}`,
    `nhà hàng mới khai trương ${name} ${year}`,
    `quán ăn đang hot ở ${name} ${year}`,
    `quán mới nổi được nhiều người xếp hàng ${name}`,
    `review quán ăn ngon mới ở ${name} tháng ${month}`,
    `địa chỉ ăn uống được giới trẻ ${name} yêu thích ${year}`,
    `quán đặc sản mới mở tại ${name} ${year}`,
    `quán ăn vỉa hè đông khách gần đây ở ${name}`,
  ].slice(0, howMany);
}

export function placeQuery(name: string, address: string, city: string): string {
  const [street = ''] = address.split(',');
  return `"${name}" ${street.trim()} ${city}`;
}

export function userPrompt(city: string, queries: readonly string[], onlyNamed: boolean): string {
  const lines = queries.map((query, index) => `${index + 1}. ${query}`);
  const scope = onlyNamed ? ['Report only the places these queries name.'] : [];
  return [`City: ${city}`, 'Queries:', ...lines, ...scope].join('\n');
}
