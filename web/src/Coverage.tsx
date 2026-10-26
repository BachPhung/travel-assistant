import type { CSSProperties } from 'react';
import { DESTINATIONS, type Place } from './destinations.ts';

// Like a real passport, each country stamps in its own ink and shape: the four Vietnamese
// cities read as one set. Tilts are fixed so the page looks hand-stamped but never reshuffles.
const INKS = ['blue', 'green', 'violet', 'amber'] as const;
const SHAPES = ['box', 'round', 'ticket'] as const;
const TILTS = [-6, 3, -2, 5, -4, 2, -7, 4, -1, 6, -3, 1, -5, 3];
const LAND_EVERY_MS = 70;

const COUNTRIES = [...new Set(DESTINATIONS.map((p) => p.country))];

function stampStyle(index: number): CSSProperties {
  return {
    rotate: `${TILTS[index % TILTS.length]}deg`,
    animationDelay: `${200 + index * LAND_EVERY_MS}ms`,
  };
}

function VisaStamp({ place, index }: { place: Place; index: number }) {
  const n = COUNTRIES.indexOf(place.country);
  const ink = INKS[n % INKS.length];
  const shape = SHAPES[n % SHAPES.length];
  return (
    <li className={`visa-stamp visa-${shape} ink-${ink}`} style={stampStyle(index)}>
      <span className="stamp-city">{place.city}</span>
      {place.city !== place.country && <span className="stamp-country">{place.country}</span>}
    </li>
  );
}

/** The places the guides cover, as a passport page: questions about anywhere else get
 *  "not in the guides yet" */
export function Coverage() {
  return (
    <figure className="visa">
      <ul className="visa-page" aria-label="Cities the guides cover">
        {DESTINATIONS.map((place, i) => (
          <VisaStamp key={place.city} place={place} index={i} />
        ))}
      </ul>
      <figcaption>
        Ask about anywhere else and you’ll be told it isn’t in the guides yet.
      </figcaption>
    </figure>
  );
}
