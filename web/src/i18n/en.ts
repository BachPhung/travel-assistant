// The interface's texts in English, and the shape every other language has to fill.
// - A text is a whole sentence: never glue texts together in a component.
// - A text with values is a function of ONE object of named values, and nothing but a template.
// - When a text changes its meaning, rename its key: the compiler then points at every language.
// Names of places are content, not interface: see places.ts.
// Keep this file free of imports: the API's tests read it (src/tests/display-codes.test.ts) to
// check that every code the API sends has a text here.
export const en = {
  /** What several pages share */
  app: {
    name: 'Travel Assistant',
    newChat: 'New chat',
    loading: 'Loading…',
    // A failure too, but it takes a value: `errors` holds plain strings only, to be looked up by code
    httpError: ({ status }: { status: number }) =>
      `Something went wrong (${status}). Please try again.`,
  },
  language: {
    label: 'Language',
  },
  theme: {
    toDark: 'Switch to dark theme',
    toLight: 'Switch to light theme',
  },
  landing: {
    headline: ({ guides }: { guides: number }) =>
      `Practical answers from ${guides}\u00a0city guides`,
    lede: 'Ask about opening hours, tickets and getting around, in English or Vietnamese.',
    signIn: 'Sign in with Google',
    free: 'Free, up to 20 questions a day.',
  },
  carousel: {
    label: 'Cities the guides cover',
    photos: 'Photos',
    role: 'carousel', // read out by screen readers in place of "region"
    slideRole: 'slide',
    slide: ({ position, total }: { position: number; total: number }) => `${position} of ${total}`,
    caption: ({ landmark, city }: { landmark: string; city: string }) => `${landmark} - ${city}`,
    current: (v: { landmark: string; city: string; position: number; total: number }) =>
      `${v.landmark} - ${v.city}, ${v.position} of ${v.total}`,
    previous: 'Previous city',
    next: 'Next city',
    pause: 'Pause',
    play: 'Play',
  },
  chat: {
    greeting: 'Where are you going?',
    conversation: 'Conversation',
    showMenu: 'Show conversations',
    closeMenu: 'Close conversations',
    stopped: '(stopped)',
    feedback: 'Was this answer useful?',
    useful: 'Useful',
    notUseful: 'Not useful',
  },
  composer: {
    placeholder: 'Ask about opening hours, tickets, getting around…',
    label: 'Your question',
    ask: 'Ask',
    stop: 'Stop',
  },
  sidebar: {
    label: 'Conversations',
    empty: 'Your conversations will be listed here.',
    signOut: 'Sign out',
    groups: {
      today: 'Today',
      yesterday: 'Yesterday',
      week: 'Previous 7 days',
      earlier: 'Earlier',
    },
  },
  trips: {
    heading: 'Trip ideas',
    viewAll: 'View all',
    showLess: 'Show less',
    title: ({ days, city }: { days: number; city: string }) => `${days} days in ${city}`,
    question: ({ days, city }: { days: number; city: string }) =>
      `Plan a ${days}-day trip to ${city}`,
    landmarkIn: ({ landmark, country }: { landmark: string; country: string }) =>
      `${landmark}, ${country}`,
    note: 'Ask about anywhere else and you’ll be told it isn’t in the guides yet. Photos are cropped.',
    photo: 'Photo',
  },
  /** Progress while an answer is on its way. Keys are codes: `sending` is ours, the rest the API's */
  status: {
    sending: 'Sending…',
    reading_question: 'Reading your question…',
    searching_guides: 'Searching the travel guides…',
    picking_passages: 'Picking the relevant passages…',
    writing_answer: 'Writing the answer…',
    no_matching_guides: 'No matching guides yet…',
    checking_weather: 'Checking the weather…',
  },
  /** Failures the web app notices itself. Keys are its own codes: see `failed` in failure-text.ts */
  errors: {
    signedOut: 'Please sign in again.',
    sessionExpired: 'Your session has expired, please sign in again.',
    signInFailed: 'Sign-in failed. Please try again.',
    tooManyRequests: 'Too many requests, please wait a moment and try again.',
    noAnswer: 'The server sent no answer.',
    connectionLost: 'The connection was lost. Please try again.',
    historyFailed: 'Could not load this conversation. Pick it again in the list to retry.',
    threadsFailed: 'Could not load your conversations.',
    unknown: 'Something went wrong. Please try again.',
  },
  /** Failures the API reports. Keys are the API's codes */
  serverErrors: {
    user_limit: 'You have reached today’s question limit. It resets at 00:00 UTC.',
    global_limit: 'The assistant is busy today. Please try again tomorrow.',
    timeout: 'This is taking too long, please try again.',
    failed: 'Something went wrong, please try again.',
  },
};

export type Messages = typeof en;
