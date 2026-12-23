import { useState } from 'react';
import { placeOf } from './destinations.ts';
import {
  FEATURED_COUNT,
  TRIP_IDEAS,
  tripQuestion,
  tripTitle,
  type TripIdea,
} from './trip-ideas.ts';

type Props = { disabled: boolean; onPick: (question: string) => void };

/** Trips to start from. "View all" also shows which cities the guides cover */
export function TripIdeas({ disabled, onPick }: Props) {
  const [showAll, setShowAll] = useState(false);
  const ideas = showAll ? TRIP_IDEAS : TRIP_IDEAS.slice(0, FEATURED_COUNT);

  return (
    <section className="trips" aria-labelledby="trips-title">
      <div className="trips-head">
        <h2 id="trips-title">Trip ideas</h2>
        <button
          className="quiet"
          aria-expanded={showAll}
          aria-controls="trips-list"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? 'Show less' : 'View all'}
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
      <p className="trips-note">
        Ask about anywhere else and you’ll be told it isn’t in the guides yet. Photos are cropped.
      </p>
    </section>
  );
}

function TripCard({ idea, disabled, onPick }: { idea: TripIdea } & Props) {
  const { city, country } = placeOf(idea.source);
  return (
    <button className="trip" disabled={disabled} onClick={() => onPick(tripQuestion(idea))}>
      <img src={idea.photo} alt="" width={640} height={400} loading="lazy" decoding="async" />
      <span className="trip-text">
        <span className="trip-title">{tripTitle(idea)}</span>
        <span className="trip-place">
          {city === country ? idea.landmark : `${idea.landmark}, ${country}`}
        </span>
      </span>
    </button>
  );
}

function Credit({ credit }: { credit: TripIdea['credit'] }) {
  const { author, page, license, licenseUrl } = credit;
  return (
    <p className="trip-credit">
      Photo:{' '}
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
