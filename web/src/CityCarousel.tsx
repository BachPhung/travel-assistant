import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { placeOf } from './destinations.ts';
import { TRIP_IDEAS } from './trip-ideas.ts';
import { wrapIndex } from './wrap-index.ts';

const MOVE_EVERY_MS = 5000;
const SCROLL_SETTLED_MS = 120;
const COUNT = TRIP_IDEAS.length;

const wrap = (index: number) => wrapIndex(index, COUNT);
const captionOf = (index: number) => {
  const idea = TRIP_IDEAS[index];
  return idea ? `${idea.landmark} - ${placeOf(idea.source).city}` : '';
};

/** One landmark per guide: a row of photos that scrolls sideways, so a swipe needs no code */
export function CityCarousel() {
  const listRef = useRef<HTMLDivElement>(null);
  const settledTimer = useRef<number>(undefined);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [pointed, setPointed] = useState(false); // the visitor is looking closer

  function show(next: number) {
    const list = listRef.current;
    if (!list) return;
    const target = wrap(next);
    // From the last to the first photo it jumps, instead of running back past all the others
    const behavior = target === next ? 'auto' : 'instant';
    list.scrollTo({ left: target * list.clientWidth, behavior });
    setIndex(target);
  }

  // Any change of photo, by the visitor too, starts the wait again
  useEffect(() => {
    if (!playing || pointed) return;
    const timer = window.setTimeout(() => show(index + 1), MOVE_EVERY_MS);
    return () => window.clearTimeout(timer);
  }, [playing, pointed, index]);

  useEffect(() => () => window.clearTimeout(settledTimer.current), []);

  // After a swipe: which photo did it stop at?
  function onScroll() {
    window.clearTimeout(settledTimer.current);
    settledTimer.current = window.setTimeout(() => {
      const list = listRef.current;
      if (list) setIndex(Math.min(Math.round(list.scrollLeft / list.clientWidth), COUNT - 1));
    }, SCROLL_SETTLED_MS);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    show(e.key === 'ArrowRight' ? index + 1 : index - 1);
  }

  const near = [wrap(index - 1), index, wrap(index + 1)];

  return (
    <section
      className="cities"
      aria-roledescription="carousel"
      aria-label="Cities the guides cover"
    >
      <div
        ref={listRef}
        className="cities-photos"
        role="group"
        tabIndex={0}
        aria-label="Photos"
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onPointerEnter={() => setPointed(true)}
        onPointerLeave={() => setPointed(false)}
      >
        {TRIP_IDEAS.map((idea, i) => (
          <div
            key={idea.source}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${COUNT}`}
          >
            <img
              src={idea.tallPhoto}
              alt=""
              width={900}
              height={1000}
              loading={near.includes(i) ? 'eager' : 'lazy'}
              decoding="async"
            />
            <p>{captionOf(i)}</p>
          </div>
        ))}
      </div>

      <div className="cities-foot">
        <p className="fineprint">
          Ask about anywhere else and you’ll be told it isn’t in the guides yet.
        </p>
        <div className="cities-controls">
          <button className="quiet" aria-label="Previous city" onClick={() => show(index - 1)}>
            <Icon path="M12.5 4.5 7 10l5.5 5.5" />
          </button>
          <button
            className="quiet"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => setPlaying(!playing)}
          >
            <Icon path={playing ? 'M7 5v10M13 5v10' : 'M7 4.5v11l8.5-5.5Z'} />
          </button>
          <button className="quiet" aria-label="Next city" onClick={() => show(index + 1)}>
            <Icon path="M7.5 4.5 13 10l-5.5 5.5" />
          </button>
        </div>
      </div>
      <p className="visually-hidden" aria-live={playing ? 'off' : 'polite'}>
        {`${captionOf(index)}, ${index + 1} of ${COUNT}`}
      </p>
    </section>
  );
}

function Icon({ path }: { path: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path
        d={path}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}
