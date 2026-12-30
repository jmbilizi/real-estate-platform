import { MAX_JOINED_PLACES, type Place } from '@social/contracts';
import { type Queryable, transaction } from '../shared/db';

export interface MemberRecord {
  publicName: string | null;
  places: Place[];
}

export type JoinResult = 'joined' | 'already' | 'limit';

export interface MembersStore {
  member(accountId: string): Promise<MemberRecord | null>;
  setPublicName(accountId: string, publicName: string): Promise<void>;
  /** Stores the place on its first join. The member gets `publicName` only when it has none. */
  join(accountId: string, place: Place, publicName: string | null): Promise<JoinResult>;
  /** True when the account was a member of the place. */
  leave(accountId: string, placeKey: string): Promise<boolean>;
}

interface PlaceRow {
  place_key: string;
  kind: 'city' | 'neighborhood';
  label: string;
}

export function createMembersStore(pool: Queryable): MembersStore {
  return {
    async member(accountId) {
      const { rows } = await pool.query(
        'SELECT public_name FROM connect.members WHERE account_id = $1',
        [accountId],
      );
      const row = rows[0] as { public_name: string | null } | undefined;
      if (row === undefined) return null;
      const places = await pool.query(
        `SELECT p.place_key, p.kind, p.label
           FROM connect.memberships m JOIN connect.places p USING (place_key)
          WHERE m.account_id = $1
          ORDER BY m.joined_at, p.place_key`,
        [accountId],
      );
      return {
        publicName: row.public_name,
        places: (places.rows as PlaceRow[]).map((p) => ({
          placeKey: p.place_key,
          kind: p.kind,
          label: p.label,
        })),
      };
    },

    async setPublicName(accountId, publicName) {
      await pool.query(
        `INSERT INTO connect.members (account_id, public_name) VALUES ($1, $2)
         ON CONFLICT (account_id) DO UPDATE SET public_name = EXCLUDED.public_name`,
        [accountId, publicName],
      );
    },

    join(accountId, place, publicName) {
      return transaction(pool, async (client) => {
        // One join at a time for one account, so two requests cannot pass the limit together.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
        await client.query(
          `INSERT INTO connect.members (account_id, public_name) VALUES ($1, $2)
           ON CONFLICT (account_id) DO UPDATE
             SET public_name = COALESCE(connect.members.public_name, EXCLUDED.public_name)`,
          [accountId, publicName],
        );
        const held = await client.query(
          'SELECT place_key FROM connect.memberships WHERE account_id = $1',
          [accountId],
        );
        const keys = (held.rows as { place_key: string }[]).map((row) => row.place_key);
        if (keys.includes(place.placeKey)) return 'already';
        if (keys.length >= MAX_JOINED_PLACES) return 'limit';
        await client.query(
          `INSERT INTO connect.places (place_key, kind, label) VALUES ($1, $2, $3)
           ON CONFLICT (place_key) DO NOTHING`,
          [place.placeKey, place.kind, place.label],
        );
        await client.query(
          'INSERT INTO connect.memberships (account_id, place_key) VALUES ($1, $2)',
          [accountId, place.placeKey],
        );
        return 'joined';
      });
    },

    async leave(accountId, placeKey) {
      const { rows } = await pool.query(
        `DELETE FROM connect.memberships WHERE account_id = $1 AND place_key = $2
         RETURNING place_key`,
        [accountId, placeKey],
      );
      return rows.length > 0;
    },
  };
}
