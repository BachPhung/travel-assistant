import 'dotenv/config';
import { z } from 'zod';

export const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    PORT: z.coerce.number().default(3000),
    ANTHROPIC_API_KEY: z.string(),
  })
  .parse(process.env);
