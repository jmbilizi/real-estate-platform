import {
  LEAD_MESSAGE_MAX_LENGTH,
  type LeadMessage,
  type LeadMessageSender,
  type LeadStatus,
  type LeadThread,
  type LeadThreadState,
} from '@cribstop/property-contracts';
import type { TransactionalPool } from './lead-status-write';
import type { Queryable } from './write';

/**
 * Reads and writes for the messages on a lead (#1091). The caller is named by `Viewer`. The
 * viewer scopes every statement: the buyer by `account_id`, the agent by the OPEN assignment of the
 * profile. A lead outside that scope reads as absent, so an id reveals nothing. No statement or
 * error here carries a message text outside a bound parameter.
 */

export type Viewer =
  | { side: 'buyer'; accountId: string }
  | { side: 'agent'; agentProfileId: string }
  | { side: 'staff' };

/** The statuses that take new messages, after the agent accepted. */
const WRITABLE_STATUSES: readonly LeadStatus[] = [
  'accepted',
  'contacted',
  'touring',
  'under_contract',
];

/** A sender writes at most this many texts on one lead in one hour. */
export const MESSAGES_PER_HOUR = 60;

interface Context {
  status: LeadStatus;
  assignmentId: string | null;
  accepted: boolean;
  endedAt: Date | null;
  assignedAt: Date | null;
}

interface ContextRow {
  status: LeadStatus;
  assignment_id: string | null;
  assigned_at: Date | null;
  accepted_at: Date | null;
  buyer_ended_at: Date | null;
}

/**
 * The lead as the viewer may see it, or `null`. `lock` takes a share lock on the lead row, so a
 * status change (which locks the row for update) runs before or after this read, never between
 * this read and the insert that follows it.
 */
async function findContext(
  db: Queryable,
  viewer: Viewer,
  leadId: string,
  lock: boolean,
): Promise<Context | null> {
  const scope =
    viewer.side === 'buyer'
      ? { sql: 'AND i.account_id = $2', value: viewer.accountId }
      : viewer.side === 'agent'
        ? { sql: 'AND a.agent_profile_id = $2', value: viewer.agentProfileId }
        : null;
  const { rows } = await db.query<ContextRow>(
    `SELECT i.status, a.id AS assignment_id, a.assigned_at, a.accepted_at, s.buyer_ended_at
       FROM listing_inquiries i
       LEFT JOIN lead_assignments a ON a.lead_id = i.id AND a.ended_at IS NULL
       LEFT JOIN lead_message_state s ON s.lead_id = i.id
      WHERE i.id = $1 ${scope?.sql ?? ''}
      ${lock ? 'FOR SHARE OF i' : ''}`,
    scope === null ? [leadId] : [leadId, scope.value],
  );
  const row = rows[0];
  if (row === undefined) return null;
  return {
    status: row.status,
    assignmentId: row.assignment_id,
    accepted: row.accepted_at !== null,
    endedAt: row.buyer_ended_at,
    assignedAt: row.assigned_at,
  };
}

/** The buyer ended the talk for the current assignment, or for the last one when none is open. */
function isEnded(ctx: Context): boolean {
  if (ctx.endedAt === null) return false;
  return ctx.assignedAt === null || ctx.endedAt >= ctx.assignedAt;
}

function stateOf(ctx: Context): LeadThreadState {
  if (isEnded(ctx)) return 'ended';
  return ctx.accepted && ctx.assignmentId !== null && WRITABLE_STATUSES.includes(ctx.status)
    ? 'open'
    : 'read_only';
}

interface MessageRow {
  id: string;
  sender_role: LeadMessageSender;
  body: string;
  created_at: Date;
  /** The full-precision time. A JS `Date` keeps milliseconds, so a cursor built from it lags. */
  created_raw: string;
}

const toMessage = (row: MessageRow): LeadMessage => ({
  id: row.id,
  sender: row.sender_role,
  body: row.body,
  sentAt: row.created_at.toISOString(),
});

/** The buyer reads every assignment. The agent reads the open assignment only. */
async function findMessages(
  db: Queryable,
  viewer: Viewer,
  leadId: string,
  ctx: Context,
): Promise<MessageRow[]> {
  const agentScope = viewer.side === 'agent';
  const { rows } = await db.query<MessageRow>(
    `SELECT id, sender_role, body, created_at, created_at::text AS created_raw FROM lead_messages
      WHERE lead_id = $1 ${agentScope ? 'AND assignment_id = $2' : ''}
      ORDER BY created_at, id`,
    agentScope ? [leadId, ctx.assignmentId] : [leadId],
  );
  return rows;
}

/**
 * The thread of the viewer, or `null`. A buyer or agent read moves that side's read cursor to the
 * newest text read, so the unread count drops to zero. A staff read moves nothing.
 */
export async function readThread(
  db: Queryable,
  viewer: Viewer,
  leadId: string,
): Promise<LeadThread | null> {
  const ctx = await findContext(db, viewer, leadId, false);
  if (ctx === null) return null;
  const rows = await findMessages(db, viewer, leadId, ctx);
  const newest = rows[rows.length - 1];
  if (newest !== undefined && viewer.side !== 'staff') {
    const column = viewer.side === 'buyer' ? 'buyer_read_at' : 'agent_read_at';
    await db.query(
      `INSERT INTO lead_message_state (lead_id, ${column}) VALUES ($1, $2)
       ON CONFLICT (lead_id) DO UPDATE
          SET ${column} = greatest(lead_message_state.${column}, EXCLUDED.${column})`,
      [leadId, newest.created_raw],
    );
  }
  return { state: stateOf(ctx), messages: rows.map(toMessage) };
}

/** A staff read of a thread. The audit row goes in BEFORE any text leaves. */
export async function readThreadForStaff(
  db: Queryable,
  leadId: string,
  actor: { accountId: string; role: string },
): Promise<LeadThread | null> {
  const ctx = await findContext(db, { side: 'staff' }, leadId, false);
  if (ctx === null) return null;
  await db.query(
    'INSERT INTO lead_access_audit (lead_id, actor_account_id, actor_role) VALUES ($1, $2, $3)',
    [leadId, actor.accountId, actor.role],
  );
  const rows = await findMessages(db, { side: 'staff' }, leadId, ctx);
  return { state: stateOf(ctx), messages: rows.map(toMessage) };
}

export type SendResult =
  | { ok: true; message: LeadMessage }
  | { ok: false; reason: 'not_found' | 'closed' | 'rate_limited' };

/** Runs `work` in one transaction on a client of the pool. */
async function inTransaction<T>(
  pool: TransactionalPool,
  work: (client: Queryable) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let releaseError: Error | undefined;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    releaseError = await client.query('ROLLBACK').then(
      () => undefined,
      (rollbackError: unknown) =>
        rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError)),
    );
    throw error;
  } finally {
    client.release(releaseError);
  }
}

/**
 * One text from the buyer or the agent. The state check, the rate check and the insert run in one
 * transaction behind the share lock, so a text never lands after an unassign or a buyer stop.
 */
export async function sendMessage(
  pool: TransactionalPool,
  viewer: Exclude<Viewer, { side: 'staff' }>,
  senderAccountId: string,
  leadId: string,
  body: string,
): Promise<SendResult> {
  if (body.length > LEAD_MESSAGE_MAX_LENGTH || body.trim() === '') {
    throw new Error('The message body is checked before this call.');
  }
  return inTransaction(pool, async (client): Promise<SendResult> => {
    const ctx = await findContext(client, viewer, leadId, true);
    if (ctx === null) return { ok: false, reason: 'not_found' };
    if (stateOf(ctx) !== 'open' || ctx.assignmentId === null) {
      return { ok: false, reason: 'closed' };
    }
    const recent = await client.query<{ count: string }>(
      `SELECT count(*) AS count FROM lead_messages
        WHERE lead_id = $1 AND sender_account_id = $2 AND created_at > now() - interval '1 hour'`,
      [leadId, senderAccountId],
    );
    if (Number(recent.rows[0]?.count ?? 0) >= MESSAGES_PER_HOUR) {
      return { ok: false, reason: 'rate_limited' };
    }
    const { rows } = await client.query<MessageRow>(
      `INSERT INTO lead_messages (lead_id, assignment_id, sender_role, sender_account_id, body)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, sender_role, body, created_at, created_at::text AS created_raw`,
      [leadId, ctx.assignmentId, viewer.side, senderAccountId, body],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('The message insert returned no row.');
    return { ok: true, message: toMessage(row) };
  });
}

export type EndResult = 'ended' | 'not_found' | 'closed';

/** The buyer stops the talk. A repeat call changes nothing and answers `ended`. */
export async function endConversation(
  pool: TransactionalPool,
  accountId: string,
  leadId: string,
): Promise<EndResult> {
  return inTransaction(pool, async (client): Promise<EndResult> => {
    const ctx = await findContext(client, { side: 'buyer', accountId }, leadId, true);
    if (ctx === null) return 'not_found';
    const state = stateOf(ctx);
    if (state === 'ended') return 'ended';
    if (state !== 'open') return 'closed';
    await client.query(
      `INSERT INTO lead_message_state (lead_id, buyer_ended_at) VALUES ($1, now())
       ON CONFLICT (lead_id) DO UPDATE SET buyer_ended_at = now()`,
      [leadId],
    );
    return 'ended';
  });
}
