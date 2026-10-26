import { z } from 'zod';

// The site's CSP forbids eval: tell zod not to compile parsers with new Function(), and not to
// probe for it either (the probe alone logs a CSP violation). Imported first in main.tsx, before
// any module builds a schema.
z.config({ jitless: true });
