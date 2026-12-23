import { placeOf } from './destinations.ts';

/** A trip the start page suggests: one per guide, with a photo of a landmark there */
export type TripIdea = {
  source: string; // the guide
  days: 2 | 3; // a length the guide has an itinerary for
  landmark: string;
  original: string; // the full photo, under data/docs/images
  photo: string; // both cut from the original by scripts/make-trip-photos.ts
  tallPhoto: string; // for the landing page
  credit: { author: string; page: string; license: string; licenseUrl?: string };
};

export const tripTitle = ({ source, days }: TripIdea) => `${days} days in ${placeOf(source).city}`;

export const tripQuestion = ({ source, days }: TripIdea) =>
  `Plan a ${days}-day trip to ${placeOf(source).city}`;

/** How many are shown before "View all" */
export const FEATURED_COUNT = 3;

// To add a city: an entry here, then `npx tsx scripts/make-trip-photos.ts`. Each photo is a literal
// new URL(...) so that the build finds the file. Credits are copied from data/sources/image-credits.md.
export const TRIP_IDEAS: TripIdea[] = [
  {
    source: 'vietnam_da-nang.md',
    days: 3,
    landmark: 'Golden Bridge',
    original: 'da-nang/ba-na-hills-golden-bridge-1.jpg',
    photo: new URL('./trip-photos/vietnam_da-nang.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/vietnam_da-nang.webp', import.meta.url).href,
    credit: {
      author: 'Vivu Vietnam',
      page: 'https://commons.wikimedia.org/wiki/File:Golden_Bridge_above_the_clouds_Ba_Na_Hills_Da_Nang_Vietnam.jpg',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    },
  },
  {
    source: 'vietnam_hanoi.md',
    days: 3,
    landmark: 'Tran Quoc Pagoda',
    original: 'hanoi/west-lake-tran-quoc-pagoda-1.jpg',
    photo: new URL('./trip-photos/vietnam_hanoi.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/vietnam_hanoi.webp', import.meta.url).href,
    credit: {
      author: 'Guerinf',
      page: 'https://commons.wikimedia.org/wiki/File:Temple_Tr%E1%BA%A5n_Qu%E1%BB%91c.jpg',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    },
  },
  {
    source: 'vietnam_ha-giang.md',
    days: 3,
    landmark: 'Rice terraces',
    original: 'ha-giang/hoang-su-phi-rice-terraces-1.jpg',
    photo: new URL('./trip-photos/vietnam_ha-giang.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/vietnam_ha-giang.webp', import.meta.url).href,
    credit: {
      author: 'NKSTTSSHNVN',
      page: 'https://commons.wikimedia.org/wiki/File:NKS07164.jpg',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    },
  },
  {
    source: 'vietnam_ho-chi-minh-city.md',
    days: 3,
    landmark: 'Saigon River',
    original: 'ho-chi-minh-city/saigon-skydeck-and-landmark-81-skyview-1.jpg',
    photo: new URL('./trip-photos/vietnam_ho-chi-minh-city.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/vietnam_ho-chi-minh-city.webp', import.meta.url).href,
    credit: {
      author: 'Terrazzo',
      page: 'https://commons.wikimedia.org/wiki/File:Saigon_River_and_Thu_Thiem_in_2017.jpg',
      license: 'CC BY 2.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/2.0',
    },
  },
  {
    source: 'vietnam_long-xuyen.md',
    days: 2,
    landmark: 'Cathedral',
    original: 'long-xuyen/long-xuyen-cathedral-1.jpg',
    photo: new URL('./trip-photos/vietnam_long-xuyen.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/vietnam_long-xuyen.webp', import.meta.url).href,
    credit: {
      author: 'Bùi Thụy Đào Nguyên',
      page: 'https://commons.wikimedia.org/wiki/File:Nh%C3%A0_th%E1%BB%9D_ch%C3%ADnh_t%C3%B2a_Long_Xuy%C3%AAn.jpg',
      license: 'Public domain',
    },
  },
  {
    source: 'thailand_bangkok.md',
    days: 3,
    landmark: 'Wat Arun',
    original: 'bangkok/wat-arun-temple-of-dawn-1.jpg',
    photo: new URL('./trip-photos/thailand_bangkok.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/thailand_bangkok.webp', import.meta.url).href,
    credit: {
      author: 'Diego Delso',
      page: 'https://commons.wikimedia.org/wiki/File:Templo_Wat_Arun,_Bangkok,_Tailandia,_2013-08-22,_DD_37.jpg',
      license: 'CC BY-SA 3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
    },
  },
  {
    source: 'japan_tokyo.md',
    days: 3,
    landmark: 'Senso-ji',
    original: 'tokyo/senso-ji-temple-asakusa-1.jpg',
    photo: new URL('./trip-photos/japan_tokyo.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/japan_tokyo.webp', import.meta.url).href,
    credit: {
      author: 'Rickard Törnblad',
      page: 'https://commons.wikimedia.org/wiki/File:H%C5%8Dz%C5%8Dmon_gate_in_the_rain,_Sens%C5%8D-ji_temple,_Asakusa,_Tokyo,_Japan_-_September_2015.jpg',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    },
  },
  {
    source: 'singapore_singapore.md',
    days: 3,
    landmark: 'Gardens by the Bay',
    original: 'singapore/gardens-by-the-bay-1.jpg',
    photo: new URL('./trip-photos/singapore_singapore.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/singapore_singapore.webp', import.meta.url).href,
    credit: {
      author: 'Dietmar Rabich',
      page: 'https://commons.wikimedia.org/wiki/File:Singapore_(SG),_Gardens_By_The_Bay_--_2019_--_4759.jpg',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    },
  },
  {
    source: 'france_paris.md',
    days: 3,
    landmark: 'Eiffel Tower',
    original: 'paris/eiffel-tower-2.jpg',
    photo: new URL('./trip-photos/france_paris.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/france_paris.webp', import.meta.url).href,
    credit: {
      author: 'Yann Caradec from Paris, France',
      page: 'https://commons.wikimedia.org/wiki/File:La_Tour_Eiffel_vue_de_la_Tour_Saint-Jacques,_Paris_ao%C3%BBt_2014_(2).jpg',
      license: 'CC BY-SA 2.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0',
    },
  },
  {
    source: 'italy_rome.md',
    days: 3,
    landmark: 'Colosseum',
    original: 'rome/colosseum-roman-forum-and-palatine-hill-1.jpg',
    photo: new URL('./trip-photos/italy_rome.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/italy_rome.webp', import.meta.url).href,
    credit: {
      author: 'Sam valadi',
      page: 'https://commons.wikimedia.org/wiki/File:Colosseum_-_Rome_-_Italy_(16800139540).jpg',
      license: 'CC BY 2.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/2.0',
    },
  },
  {
    source: 'spain_barcelona.md',
    days: 3,
    landmark: 'Sagrada Família',
    original: 'barcelona/sagrada-familia-1.jpg',
    photo: new URL('./trip-photos/spain_barcelona.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/spain_barcelona.webp', import.meta.url).href,
    credit: {
      author: 'Jopparn',
      page: 'https://commons.wikimedia.org/wiki/File:Sagrada_Fam%C3%ADlia_2010.JPG',
      license: 'CC BY-SA 3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
    },
  },
  {
    source: 'uk_london.md',
    days: 3,
    landmark: 'Tower Bridge',
    original: 'london/tower-bridge-1.jpg',
    photo: new URL('./trip-photos/uk_london.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/uk_london.webp', import.meta.url).href,
    credit: {
      author: 'Diliff',
      page: 'https://commons.wikimedia.org/wiki/File:Tower_Bridge_London_Feb_2006.jpg',
      license: 'CC BY-SA 3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
    },
  },
  {
    source: 'usa_new-york.md',
    days: 3,
    landmark: 'Brooklyn Bridge',
    original: 'new-york/brooklyn-bridge-and-dumbo-1.jpg',
    photo: new URL('./trip-photos/usa_new-york.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/usa_new-york.webp', import.meta.url).href,
    credit: {
      author: 'MusikAnimal',
      page: 'https://commons.wikimedia.org/wiki/File:NYPD_police_boat,_Brooklyn_Bridge_and_Downtown_Brooklyn_at_sunset.JPG',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    },
  },
  {
    source: 'australia_sydney.md',
    days: 3,
    landmark: 'Opera House',
    original: 'sydney/sydney-opera-house-1.jpg',
    photo: new URL('./trip-photos/australia_sydney.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/australia_sydney.webp', import.meta.url).href,
    credit: {
      author: 'Diliff',
      page: 'https://commons.wikimedia.org/wiki/File:Sydney_Opera_House_-_Dec_2008.jpg',
      license: 'CC BY-SA 3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
    },
  },
  {
    source: 'finland_tampere.md',
    days: 3,
    landmark: 'Tammerkoski',
    original: 'tampere/tammerkoski-rapids-and-finlayson-area-1.jpg',
    photo: new URL('./trip-photos/finland_tampere.webp', import.meta.url).href,
    tallPhoto: new URL('./trip-photos/tall/finland_tampere.webp', import.meta.url).href,
    credit: {
      author: 'Methem (Mikko J. Putkonen)',
      page: 'https://commons.wikimedia.org/wiki/File:Satakunnansilta_bridge_in_Tampere_Sep2007.jpg',
      license: 'CC BY 3.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/3.0',
    },
  },
];
