import { DEFAULT_LANGUAGE, type Language } from './languages.ts';

// The guides the assistant answers from (data/docs), and what their places are called.
// This table is the list of guides: to add one, add it here and in trip-ideas.ts.

type Names = Record<Language, string>;
/** Most cities are spelled the same everywhere: only English is needed, the rest when it differs */
type CityNames = Pick<Names, typeof DEFAULT_LANGUAGE> & Partial<Names>;
type Guide = { city: CityNames; landmark: Names };

const guides = {
  'australia_sydney.md': {
    city: { en: 'Sydney' },
    landmark: { en: 'Opera House', vi: 'Nhà hát Opera' },
  },
  'finland_tampere.md': {
    city: { en: 'Tampere' },
    landmark: { en: 'Tammerkoski', vi: 'Ghềnh Tammerkoski' },
  },
  'france_paris.md': {
    city: { en: 'Paris' },
    landmark: { en: 'Eiffel Tower', vi: 'Tháp Eiffel' },
  },
  'italy_rome.md': {
    city: { en: 'Rome' },
    landmark: { en: 'Colosseum', vi: 'Đấu trường La Mã' },
  },
  'japan_tokyo.md': {
    city: { en: 'Tokyo' },
    landmark: { en: 'Senso-ji', vi: 'Chùa Senso-ji' },
  },
  'singapore_singapore.md': {
    city: { en: 'Singapore' },
    landmark: { en: 'Gardens by the Bay', vi: 'Gardens by the Bay' },
  },
  'spain_barcelona.md': {
    city: { en: 'Barcelona' },
    landmark: { en: 'Sagrada Família', vi: 'Nhà thờ Sagrada Família' },
  },
  'thailand_bangkok.md': {
    city: { en: 'Bangkok' },
    landmark: { en: 'Wat Arun', vi: 'Chùa Wat Arun' },
  },
  'uk_london.md': {
    city: { en: 'London' },
    landmark: { en: 'Tower Bridge', vi: 'Cầu Tháp London' },
  },
  'usa_new-york.md': {
    city: { en: 'New York' },
    landmark: { en: 'Brooklyn Bridge', vi: 'Cầu Brooklyn' },
  },
  'vietnam_da-nang.md': {
    city: { en: 'Da Nang', vi: 'Đà Nẵng' },
    landmark: { en: 'Golden Bridge', vi: 'Cầu Vàng' },
  },
  'vietnam_ha-giang.md': {
    city: { en: 'Ha Giang', vi: 'Hà Giang' },
    landmark: { en: 'Rice terraces', vi: 'Ruộng bậc thang' },
  },
  'vietnam_hanoi.md': {
    city: { en: 'Hanoi', vi: 'Hà Nội' },
    landmark: { en: 'Tran Quoc Pagoda', vi: 'Chùa Trấn Quốc' },
  },
  'vietnam_ho-chi-minh-city.md': {
    city: { en: 'Ho Chi Minh City', vi: 'TP. Hồ Chí Minh' },
    landmark: { en: 'Saigon River', vi: 'Sông Sài Gòn' },
  },
  'vietnam_long-xuyen.md': {
    city: { en: 'Long Xuyen', vi: 'Long Xuyên' },
    landmark: { en: 'Cathedral', vi: 'Nhà thờ chính tòa' },
  },
} satisfies Record<string, Guide>; // only to learn the guides' names: PLACES below is what is read

export type GuideSource = keyof typeof guides;

const PLACES: Record<GuideSource, Guide> = guides;

type CountryOf<Source> = Source extends `${infer Country}_${string}` ? Country : never;

/** By the first part of a guide's file name. The type asks for the country of every guide */
const COUNTRIES: Record<CountryOf<GuideSource>, Names> = {
  australia: { en: 'Australia', vi: 'Úc' },
  finland: { en: 'Finland', vi: 'Phần Lan' },
  france: { en: 'France', vi: 'Pháp' },
  italy: { en: 'Italy', vi: 'Ý' },
  japan: { en: 'Japan', vi: 'Nhật Bản' },
  singapore: { en: 'Singapore', vi: 'Singapore' },
  spain: { en: 'Spain', vi: 'Tây Ban Nha' },
  thailand: { en: 'Thailand', vi: 'Thái Lan' },
  uk: { en: 'UK', vi: 'Anh' },
  usa: { en: 'USA', vi: 'Mỹ' },
  vietnam: { en: 'Vietnam', vi: 'Việt Nam' },
};

const isGuide = (source: string): source is GuideSource => Object.hasOwn(PLACES, source);
const hasCountry = (slug: string): slug is keyof typeof COUNTRIES => Object.hasOwn(COUNTRIES, slug);

export const GUIDES = Object.keys(PLACES).filter(isGuide);

/** "ho-chi-minh-city" → "Ho Chi Minh City": the name of a place we have no names for */
const fromSlug = (slug: string) =>
  slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const slugsOf = (source: string) => source.replace(/\.md$/, '').split('_');

/** What to call a guide's place in a language */
export function placeNames(source: GuideSource, language: Language) {
  const { city, landmark } = PLACES[source];
  const [countrySlug = '', citySlug = ''] = slugsOf(source);
  return {
    city: city[language] ?? city[DEFAULT_LANGUAGE],
    country: hasCountry(countrySlug) ? COUNTRIES[countrySlug][language] : fromSlug(countrySlug),
    landmark: landmark[language],
    /** A city that is its own country, like Singapore: naming both would say it twice */
    isCityState: countrySlug === citySlug,
  };
}

/**
 * The city of any guide, for a citation. A guide this page does not know (one added after the page
 * was built) is named after its file.
 */
export const cityName = (source: string, language: Language): string =>
  isGuide(source) ? placeNames(source, language).city : fromSlug(slugsOf(source).at(-1) ?? source);
