import { useState } from 'react';
import { useLanguage, useMessages } from './i18n/language.ts';
import { placeNames } from './i18n/places.ts';
import { FEATURED_COUNT, TRIP_IDEAS, type TripIdea } from './trip-ideas.ts';

type Props = { disabled: boolean; onPick: (question: string) => void };

/** Trips to start from. "View all" also shows which cities the guides cover */
export function TripIdeas({ disabled, onPick }: Props) {
  const t = useMessages();
  const [showAll, setShowAll] = useState(false);
  const ideas = showAll ? TRIP_IDEAS : TRIP_IDEAS.slice(0, FEATURED_COUNT);

  return (
    <section className="trips" aria-labelledby="trips-title">
      <div className="trips-head">
        <h2 id="trips-title">{t.trips.heading}</h2>
        <button
          className="quiet"
          aria-expanded={showAll}
          aria-controls="trips-list"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? t.trips.showLess : t.trips.viewAll}
        </button>
      </div>
      <ul id="trips-list">
        {ideas.map((idea) => (
          <li key={idea.source}>
            <TripCard idea={idea} disabled={disabled} onPick={onPick} />
            <Credit credit={idea.credit} />
          </li>
        ))}
      </ul>
      <p className="trips-note">{t.trips.note}</p>
    </section>
  );
}

function TripCard({ idea, disabled, onPick }: { idea: TripIdea } & Props) {
  const t = useMessages();
  const { city, country, landmark, isCityState } = placeNames(idea.source, useLanguage());
  const trip = { days: idea.days, city };
  return (
    <button className="trip" disabled={disabled} onClick={() => onPick(t.trips.question(trip))}>
      <img src={idea.photo} alt="" width={640} height={400} loading="lazy" decoding="async" />
      <span className="trip-text">
        <span className="trip-title">{t.trips.title(trip)}</span>
        <span className="trip-place">
          {isCityState ? landmark : t.trips.landmarkIn({ landmark, country })}
        </span>
      </span>
    </button>
  );
}

function Credit({ credit }: { credit: TripIdea['credit'] }) {
  const t = useMessages();
  const { author, page, license, licenseUrl } = credit;
  return (
    <p className="trip-credit">
      {t.trips.photo}:{' '}
      <a href={page} target="_blank" rel="noreferrer">
        {author}
      </a>
      ,{' '}
      {licenseUrl ? (
        <a href={licenseUrl} target="_blank" rel="noreferrer">
          {license}
        </a>
      ) : (
        license
      )}
    </p>
  );
}
