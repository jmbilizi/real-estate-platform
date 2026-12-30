import type {
  CreateGroupRequest,
  CreateTopicRequest,
  GroupKind,
  StaffGroup,
  StaffTopic,
  UpdateGroupRequest,
  UpdateTopicRequest,
} from '@social/contracts';
import { type Queryable, transaction } from '../shared/db';
import { isLocalKey } from '../groups/group-key';

export type CatalogResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'not-found' }
  | { kind: 'stale' }
  | { kind: 'duplicate' }
  /** A city or neighborhood group changes only its open state. */
  | { kind: 'place-locked' };

export interface CatalogStore {
  listGroups(): Promise<StaffGroup[]>;
  listTopics(): Promise<StaffTopic[]>;
  createGroup(actor: string, input: CreateGroupRequest): Promise<CatalogResult<StaffGroup>>;
  updateGroup(
    actor: string,
    groupKey: string,
    input: UpdateGroupRequest,
  ): Promise<CatalogResult<StaffGroup>>;
  createTopic(actor: string, input: CreateTopicRequest): Promise<CatalogResult<StaffTopic>>;
  updateTopic(
    actor: string,
    slug: string,
    input: UpdateTopicRequest,
  ): Promise<CatalogResult<StaffTopic>>;
}

interface GroupRow {
  group_key: string;
  kind: GroupKind;
  name: string;
  summary: string;
  sort_order: number;
  is_open: boolean;
  revision: number;
  member_count: number;
  post_count: number;
}

interface TopicRow {
  slug: string;
  name: string;
  sort_order: number;
  is_open: boolean;
  kinds: GroupKind[];
  revision: number;
  post_count: number;
}

const GROUP_SELECT = `
  SELECT g.group_key, g.kind, g.name, g.summary, g.sort_order, g.is_open, g.revision,
         (SELECT count(*)::int FROM connect.memberships m WHERE m.group_key = g.group_key) AS member_count,
         (SELECT count(*)::int FROM connect.posts p
           WHERE p.group_key = g.group_key AND p.deleted_at IS NULL) AS post_count
    FROM connect.groups g`;

const TOPIC_SELECT = `
  SELECT t.slug, t.name, t.sort_order, t.is_open, t.kinds, t.revision,
         (SELECT count(*)::int FROM connect.posts p
           WHERE p.topic = t.slug AND p.deleted_at IS NULL) AS post_count
    FROM connect.topics t`;

const toGroup = (row: GroupRow): StaffGroup => ({
  groupKey: row.group_key,
  kind: row.kind,
  name: row.name,
  summary: row.summary,
  sortOrder: row.sort_order,
  open: row.is_open,
  revision: row.revision,
  memberCount: row.member_count,
  postCount: row.post_count,
});

const toTopic = (row: TopicRow): StaffTopic => ({
  slug: row.slug,
  name: row.name,
  sortOrder: row.sort_order,
  open: row.is_open,
  kinds: row.kinds,
  revision: row.revision,
  postCount: row.post_count,
});

const groupValues = (g: StaffGroup): object => ({
  name: g.name,
  summary: g.summary,
  sortOrder: g.sortOrder,
  open: g.open,
  ...(g.revision === 1 ? { kind: g.kind } : {}),
});
const topicValues = (t: StaffTopic): object => ({
  name: t.name,
  sortOrder: t.sortOrder,
  open: t.open,
  kinds: t.kinds,
});

async function audit(
  db: Queryable,
  entity: 'group' | 'topic',
  key: string,
  action: 'create' | 'update',
  actor: string,
  before: object | null,
  after: object,
): Promise<void> {
  await db.query(
    `INSERT INTO connect.catalog_audit (entity, key, action, actor_id, old_values, new_values)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
    [
      entity,
      key,
      action,
      actor,
      before === null ? null : JSON.stringify(before),
      JSON.stringify(after),
    ],
  );
}

export function createCatalogStore(pool: Queryable): CatalogStore {
  return {
    async listGroups() {
      const { rows } = await pool.query(
        `${GROUP_SELECT} ORDER BY g.kind, g.sort_order, g.name, g.group_key`,
      );
      return (rows as GroupRow[]).map(toGroup);
    },

    async listTopics() {
      const { rows } = await pool.query(`${TOPIC_SELECT} ORDER BY t.sort_order, t.name, t.slug`);
      return (rows as TopicRow[]).map(toTopic);
    },

    createGroup(actor, input) {
      return transaction(pool, async (db): Promise<CatalogResult<StaffGroup>> => {
        const inserted = await db.query(
          `INSERT INTO connect.groups (group_key, kind, name, summary, sort_order)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (group_key) DO NOTHING RETURNING group_key`,
          [input.groupKey, input.kind, input.name, input.summary, input.sortOrder],
        );
        if (inserted.rows.length === 0) return { kind: 'duplicate' };
        const { rows } = await db.query(`${GROUP_SELECT} WHERE g.group_key = $1`, [input.groupKey]);
        const group = toGroup(rows[0] as GroupRow);
        await audit(db, 'group', group.groupKey, 'create', actor, null, groupValues(group));
        return { kind: 'ok', value: group };
      });
    },

    updateGroup(actor, groupKey, input) {
      return transaction(pool, async (db): Promise<CatalogResult<StaffGroup>> => {
        // The row lock makes two staff edits take turns. The second one sees the new revision.
        const found = await db.query(`${GROUP_SELECT} WHERE g.group_key = $1 FOR UPDATE OF g`, [
          groupKey,
        ]);
        if (found.rows.length === 0) return { kind: 'not-found' };
        const before = toGroup(found.rows[0] as GroupRow);
        if (before.revision !== input.revision) return { kind: 'stale' };
        const editsText =
          input.name !== undefined || input.summary !== undefined || input.sortOrder !== undefined;
        if (isLocalKey(groupKey) && editsText) return { kind: 'place-locked' };
        await db.query(
          `UPDATE connect.groups
              SET name = $2, summary = $3, sort_order = $4, is_open = $5, revision = revision + 1
            WHERE group_key = $1`,
          [
            groupKey,
            input.name ?? before.name,
            input.summary ?? before.summary,
            input.sortOrder ?? before.sortOrder,
            input.open ?? before.open,
          ],
        );
        const { rows } = await db.query(`${GROUP_SELECT} WHERE g.group_key = $1`, [groupKey]);
        const after = toGroup(rows[0] as GroupRow);
        await audit(
          db,
          'group',
          groupKey,
          'update',
          actor,
          groupValues(before),
          groupValues(after),
        );
        return { kind: 'ok', value: after };
      });
    },

    createTopic(actor, input) {
      return transaction(pool, async (db): Promise<CatalogResult<StaffTopic>> => {
        const inserted = await db.query(
          `INSERT INTO connect.topics (slug, name, sort_order, kinds)
           VALUES ($1, $2, $3, $4) ON CONFLICT (slug) DO NOTHING RETURNING slug`,
          [input.slug, input.name, input.sortOrder, [...new Set(input.kinds)]],
        );
        if (inserted.rows.length === 0) return { kind: 'duplicate' };
        const { rows } = await db.query(`${TOPIC_SELECT} WHERE t.slug = $1`, [input.slug]);
        const topic = toTopic(rows[0] as TopicRow);
        await audit(db, 'topic', topic.slug, 'create', actor, null, topicValues(topic));
        return { kind: 'ok', value: topic };
      });
    },

    updateTopic(actor, slug, input) {
      return transaction(pool, async (db): Promise<CatalogResult<StaffTopic>> => {
        const found = await db.query(`${TOPIC_SELECT} WHERE t.slug = $1 FOR UPDATE OF t`, [slug]);
        if (found.rows.length === 0) return { kind: 'not-found' };
        const before = toTopic(found.rows[0] as TopicRow);
        if (before.revision !== input.revision) return { kind: 'stale' };
        await db.query(
          `UPDATE connect.topics
              SET name = $2, sort_order = $3, kinds = $4, is_open = $5, revision = revision + 1
            WHERE slug = $1`,
          [
            slug,
            input.name ?? before.name,
            input.sortOrder ?? before.sortOrder,
            input.kinds === undefined ? before.kinds : [...new Set(input.kinds)],
            input.open ?? before.open,
          ],
        );
        const { rows } = await db.query(`${TOPIC_SELECT} WHERE t.slug = $1`, [slug]);
        const after = toTopic(rows[0] as TopicRow);
        await audit(db, 'topic', slug, 'update', actor, topicValues(before), topicValues(after));
        return { kind: 'ok', value: after };
      });
    },
  };
}
