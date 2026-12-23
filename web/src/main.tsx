import './zod-config.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted (no request to a font CDN); every face includes the Vietnamese subset
import '@fontsource-variable/source-serif-4/opsz.css';
import '@fontsource-variable/source-serif-4/opsz-italic.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import './index.css';
import App from './App.tsx';
import { initLanguage } from './i18n/language.ts';

initLanguage(navigator.languages); // before the first render: no text is ever shown in the wrong language

const root = document.getElementById('root');
if (!root) throw new Error('#root missing from index.html');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
