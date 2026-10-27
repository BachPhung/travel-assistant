// The guides the assistant answers from (data/docs). Kept here so the welcome screen can say
// what it covers; a source file name maps to its place with placeOf().
export type Place = { city: string; country: string };

const titleCase = (slug: string) =>
  slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const COUNTRY_NAMES: Record<string, string> = { uk: 'UK', usa: 'USA' };

/** "vietnam_ho-chi-minh-city.md" → { city: "Ho Chi Minh City", country: "Vietnam" } */
export function placeOf(source: string): Place {
  const [country = '', city = source] = source.replace(/\.md$/, '').split('_');
  return { city: titleCase(city), country: COUNTRY_NAMES[country] ?? titleCase(country) };
}

export const DESTINATIONS: Place[] = [
  'australia_sydney.md',
  'finland_tampere.md',
  'france_paris.md',
  'italy_rome.md',
  'japan_tokyo.md',
  'singapore_singapore.md',
  'spain_barcelona.md',
  'thailand_bangkok.md',
  'uk_london.md',
  'usa_new-york.md',
  'vietnam_da-nang.md',
  'vietnam_ha-giang.md',
  'vietnam_hanoi.md',
  'vietnam_ho-chi-minh-city.md',
  'vietnam_long-xuyen.md',
].map(placeOf);

// Real questions the guides answer (from data/eval/retrieval.jsonl), one per language mix
export const EXAMPLE_QUESTIONS = [
  'Is the Louvre open on Tuesday?',
  'Văn Miếu mở cửa mấy giờ, vé vào bao nhiêu?',
  'Do foreigners need a permit to ride the Ha Giang Loop?',
];
