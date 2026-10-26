import { DESTINATIONS } from './destinations.ts';

/** The places the guides cover: questions about anywhere else get "not in the guides yet" */
export function Coverage() {
  return (
    <p className="coverage">
      Guides for{' '}
      {DESTINATIONS.map((p, i) => (
        <span key={p.city}>
          <span className="coverage-city">{p.city}</span>
          {i < DESTINATIONS.length - 2 ? ', ' : i === DESTINATIONS.length - 2 ? ' and ' : '.'}
        </span>
      ))}
    </p>
  );
}
