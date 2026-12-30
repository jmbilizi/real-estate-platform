import type { PublicList, PublicProfile } from '@services/contracts';
import { licenseKeyOf } from '../profiles/repository';
import type { Queryable } from '../shared/db';

interface Row {
  id: string;
  published: Omit<PublicProfile, 'id' | 'licenseChecked'>;
  rotation: string;
  license_checked_on: string | null;
  license_register: string | null;
  license_checked_for: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = `id, published, license_checked_for, license_register,
  to_char(license_checked_on, 'YYYY-MM-DD') AS license_checked_on`;

function toPublic(row: Row): PublicProfile {
  const { businessName, about, categories, servicePlaces, license, website } = row.published;
  const checked =
    row.license_checked_on &&
    row.license_register &&
    row.license_checked_for === licenseKeyOf(row.published as never);
  return {
    id: row.id,
    businessName,
    about,
    categories,
    servicePlaces,
    ...(license ? { license } : {}),
    ...(website ? { website } : {}),
    licenseChecked: checked
      ? { checkedOn: row.license_checked_on as string, register: row.license_register as string }
      : null,
  };
}

/** The city key of a neighborhood key. A city key stays as it is. */
const cityOf = (place: string): string => place.split('|').slice(0, 2).join('|');

export interface Cursor {
  date: string;
  rotation: string;
  id: string;
}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

/** Null for a cursor that is not ours. */
export function decodeCursor(text: string): Cursor | null {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Partial<Cursor>;
    const ok =
      typeof value.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
      typeof value.rotation === 'string' &&
      /^[0-9a-f]{32}$/.test(value.rotation) &&
      typeof value.id === 'string' &&
      UUID.test(value.id);
    return ok ? (value as Cursor) : null;
  } catch {
    return null;
  }
}

/**
 * Published profiles for one category and place. The order is `md5(id || date)`, then the id. It
 * reads no other column, so no field, staff action or payment can move a profile.
 */
export async function listPublic(
  db: Queryable,
  query: { category: string; place: string; limit: number },
  position: { date: string; after: Cursor | null },
): Promise<PublicList> {
  const places = [...new Set([query.place, cityOf(query.place)])];
  const rows = (
    await db.query(
      `SELECT ${COLUMNS}, md5(id::text || $4::text) AS rotation
         FROM services.profiles
        WHERE is_public AND published IS NOT NULL
          AND published->'categories' ? $1
          AND published->'servicePlaces' ?| $2::text[]
          AND ($5::text IS NULL OR (md5(id::text || $4::text), id::text) > ($5::text, $6::text))
        ORDER BY md5(id::text || $4::text), id::text
        LIMIT $3`,
      [
        query.category,
        places,
        query.limit + 1,
        position.date,
        position.after?.rotation ?? null,
        position.after?.id ?? null,
      ],
    )
  ).rows as Row[];
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    date: position.date,
    items: page.map(toPublic),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor({ date: position.date, rotation: last.rotation, id: last.id })
        : null,
  };
}

export async function findPublic(db: Queryable, id: string): Promise<PublicProfile | null> {
  if (!UUID.test(id)) return null;
  const rows = (
    await db.query(
      `SELECT ${COLUMNS} FROM services.profiles
        WHERE id = $1 AND is_public AND published IS NOT NULL`,
      [id],
    )
  ).rows as Row[];
  return rows[0] ? toPublic(rows[0]) : null;
}
