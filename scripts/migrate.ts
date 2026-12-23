// Applies pending migrations to DATABASE_URL. `scripts/infra.sh deploy` runs it before a new version
// goes out, because the API on Lambda does not run them itself.
import { runMigrations } from '../src/migrate.js';

await runMigrations();
