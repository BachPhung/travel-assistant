// The restaurant catalog in Postgres: the only place that reads or writes its tables
import type { PoolClient } from 'pg';
import { pool } from '../db.ts';
import type { Candidate, CandidateLink, LinkKind } from './candidate.ts';

export type RestaurantStatus = 'pending' | 'listed' | 'rejected' | 'unlisted';

export type ImportedRestaurant = {
  readonly id: number;
  readonly name: string;
  readonly created: boolean;
  readonly linksAdded: number;
};

export type ImportResult =
  | { readonly ok: true; readonly imported: readonly ImportedRestaurant[] }
  | { readonly ok: false; readonly unknownCities: readonly string[] };

export type RestaurantLink = CandidateLink & {
  readonly id: number;
  readonly addedBy: string;
  readonly addedAt: string;
};

export type Restaurant = {
  readonly id: number;
  readonly city: string;
  readonly name: string;
  readonly address: string;
  readonly area: string;
  readonly dishes: string;
  readonly note: string;
  readonly openedOn: string | null;
  readonly status: RestaurantStatus;
  readonly statusReason: string | null;
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly checkedAt: string | null;
  readonly keptAt: string | null;
  readonly links: readonly RestaurantLink[];
};

type StoredPlace = { id: number; name: string; status: RestaurantStatus };

async function unknownCitiesOf(client: PoolClient, candidates: readonly Candidate[]) {
  const wanted = [...new Set(candidates.map((candidate) => candidate.city))];
  const { rows } = await client.query<{ city: string }>(
    'SELECT city FROM restaurant_cities WHERE city = ANY($1)',
    [wanted],
  );
  const known = new Set(rows.map((row) => row.city));
  return wanted.filter((city) => !known.has(city));
}

/** Adds the place as pending, or finds the one already there and leaves it as it is */
async function insertOrFind(client: PoolClient, candidate: Candidate, proposedBy: string) {
  const { city, name, address, nameKey, addressKey, area, dishes, note, openedOn } = candidate;
  const inserted = await client.query<StoredPlace>(
    `INSERT INTO restaurants
       (city, name, address, name_key, address_key, area, dishes, note, opened_on, proposed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (city, name_key, address_key) DO NOTHING
     RETURNING id, name, status`,
    [city, name, address, nameKey, addressKey, area, dishes, note, openedOn, proposedBy],
  );
  const [created] = inserted.rows;
  if (created) return { place: created, created: true };

  const existing = await client.query<StoredPlace>(
    // Locked until the import ends: a decision on this place waits, so its status here stays true
    `SELECT id, name, status FROM restaurants
     WHERE city = $1 AND name_key = $2 AND address_key = $3
     FOR UPDATE`,
    [city, nameKey, addressKey],
  );
  const [found] = existing.rows;
  if (!found) throw new Error(`restaurant "${name}" disappeared during the import`);
  return { place: found, created: false };
}

/** True when the place did not have this address yet. A known one only ever gets an earlier date. */
async function upsertLink(
  client: PoolClient,
  restaurantId: number,
  { kind, url, site, publishedOn }: CandidateLink,
  addedBy: string,
): Promise<boolean> {
  // LEAST ignores NULL, so a missing date is filled in; xmax is 0 only on a fresh row
  const { rows } = await client.query<{ inserted: boolean }>(
    `INSERT INTO restaurant_links (restaurant_id, kind, url, site, published_on, added_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (restaurant_id, url) DO UPDATE
       SET published_on = LEAST(restaurant_links.published_on, EXCLUDED.published_on)
     RETURNING (xmax = 0) AS inserted`,
    [restaurantId, kind, url, site, publishedOn, addedBy],
  );
  return rows[0]?.inserted === true;
}

// A new link changes what users see of a listed place without an approval, so it is on record
async function recordAddedLink(
  client: PoolClient,
  restaurantId: number,
  url: string,
  decidedBy: string,
) {
  await client.query(
    `INSERT INTO moderation_decisions (restaurant_id, action, detail, decided_by)
     VALUES ($1, 'add_link', $2, $3)`,
    [restaurantId, url, decidedBy],
  );
}

async function importOne(
  client: PoolClient,
  candidate: Candidate,
  proposedBy: string,
): Promise<ImportedRestaurant> {
  const { place, created } = await insertOrFind(client, candidate, proposedBy);
  let linksAdded = 0;
  for (const link of candidate.links) {
    if (!(await upsertLink(client, place.id, link, proposedBy))) continue;
    linksAdded += 1;
    if (place.status === 'listed') await recordAddedLink(client, place.id, link.url, proposedBy);
  }
  return { id: place.id, name: place.name, created, linksAdded };
}

async function importAll(
  client: PoolClient,
  candidates: readonly Candidate[],
  proposedBy: string,
): Promise<ImportResult> {
  const unknownCities = await unknownCitiesOf(client, candidates);
  if (unknownCities.length > 0) return { ok: false, unknownCities };

  let imported: readonly ImportedRestaurant[] = [];
  // One after another: a transaction has one connection, and a later entry may repeat an earlier one
  for (const candidate of candidates) {
    imported = [...imported, await importOne(client, candidate, proposedBy)];
  }
  return { ok: true, imported };
}

/** All entries in one transaction: either the whole file is imported or none of it */
export async function importCandidates(
  candidates: readonly Candidate[],
  proposedBy: string,
): Promise<ImportResult> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await importAll(client, candidates, proposedBy);
    await client.query(result.ok ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch((rollbackErr: unknown) => {
      broken = true; // the connection is not reusable
      console.error('restaurant import: rollback failed', rollbackErr);
    });
    throw err;
  } finally {
    client.release(broken);
  }
}

type LinkRow = {
  id: number;
  restaurant_id: number;
  kind: LinkKind;
  url: string;
  site: string;
  published_on: string | null;
  added_by: string;
  added_at: Date;
};

async function linkRowsOf(ids: readonly number[]) {
  const { rows } = await pool.query<LinkRow>(
    `SELECT id, restaurant_id, kind, url, site,
            to_char(published_on, 'YYYY-MM-DD') AS published_on, added_by, added_at
     FROM restaurant_links
     WHERE restaurant_id = ANY($1)
     ORDER BY id`,
    [ids],
  );
  return rows;
}

const toLink = (row: LinkRow): RestaurantLink => ({
  id: row.id,
  kind: row.kind,
  url: row.url,
  site: row.site,
  publishedOn: row.published_on,
  addedBy: row.added_by,
  addedAt: row.added_at.toISOString(),
});

type RestaurantRow = {
  id: number;
  city: string;
  name: string;
  address: string;
  area: string;
  dishes: string;
  note: string;
  opened_on: string | null;
  status: RestaurantStatus;
  status_reason: string | null;
  proposed_by: string;
  proposed_at: Date;
  checked_at: Date | null;
  kept_at: Date | null;
};

const toRestaurant = (row: RestaurantRow, links: readonly LinkRow[]): Restaurant => ({
  id: row.id,
  city: row.city,
  name: row.name,
  address: row.address,
  area: row.area,
  dishes: row.dishes,
  note: row.note,
  openedOn: row.opened_on,
  status: row.status,
  statusReason: row.status_reason,
  proposedBy: row.proposed_by,
  proposedAt: row.proposed_at.toISOString(),
  checkedAt: row.checked_at?.toISOString() ?? null,
  keptAt: row.kept_at?.toISOString() ?? null,
  links: links.map(toLink),
});

export async function listRestaurants(
  filter: { readonly city?: string; readonly status?: RestaurantStatus } = {},
): Promise<readonly Restaurant[]> {
  const { rows } = await pool.query<RestaurantRow>(
    `SELECT id, city, name, address, area, dishes, note,
            to_char(opened_on, 'YYYY-MM-DD') AS opened_on,
            status, status_reason, proposed_by, proposed_at, checked_at, kept_at
     FROM restaurants
     WHERE ($1::text IS NULL OR city = $1) AND ($2::text IS NULL OR status = $2)
     ORDER BY city, name, id`,
    [filter.city ?? null, filter.status ?? null],
  );
  const links = await linkRowsOf(rows.map((row) => row.id));
  return rows.map((row) =>
    toRestaurant(
      row,
      links.filter((link) => link.restaurant_id === row.id),
    ),
  );
}
