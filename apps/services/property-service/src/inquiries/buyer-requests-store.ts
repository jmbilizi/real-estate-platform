import {
  type BuyerRequest,
  type BuyerRequestAgent,
  buyerRequestSchema,
  type InquiryKind,
  type LeadStatus,
} from '@cribstop/property-contracts';
import { findListingCardsByIds, type ReadClient } from '../listings/repository';
import type { ContactsClient } from './account-contacts';
import { buyerStatusOf } from './buyer-request-status';

/**
 * Reads for "My requests" (#1077). Each statement filters on the calling `account_id`. No statement
 * matches on an email or a phone, and none selects a note, an audit row, a decline or a consent
 * column.
 */

interface Row {
  id: string;
  listing_id: string;
  kind: InquiryKind;
  created_at: Date;
  message: string | null;
  status: LeadStatus;
  unread_messages: string;
  agent_account_id: string | null;
  agent_name: string | null;
  licence_number: string | null;
  licence_states: string[] | null;
  brokerage: string | null;
}

export async function countBuyerRequests(pool: ReadClient, accountId: string): Promise<number> {
  const { rows } = await pool.query<{ count: string }>(
    'SELECT count(*) AS count FROM listing_inquiries WHERE account_id = $1',
    [accountId],
  );
  return Number(rows[0]?.count ?? 0);
}

/** `agent` joins only through the OPEN assignment, after the accept, to an ACTIVE profile. */
async function findRows(
  pool: ReadClient,
  accountId: string,
  limit: number,
  offset: number,
): Promise<Row[]> {
  const { rows } = await pool.query<Row>(
    `SELECT i.id, i.listing_id, i.kind, i.created_at, i.message, i.status,
            (SELECT count(m.id) FROM lead_messages m
              WHERE m.lead_id = i.id AND m.sender_role = 'agent'
                AND m.created_at > coalesce(s.buyer_read_at, '-infinity')) AS unread_messages,
            p.account_id AS agent_account_id, p.display_name AS agent_name,
            p.licence_number, p.licence_states, p.brokerage
       FROM listing_inquiries i
       LEFT JOIN lead_message_state s ON s.lead_id = i.id
       LEFT JOIN lead_assignments a
              ON a.lead_id = i.id AND a.ended_at IS NULL AND a.accepted_at IS NOT NULL
       LEFT JOIN agent_profiles p
              ON p.id = a.agent_profile_id AND p.active AND p.account_id IS NOT NULL
      WHERE i.account_id = $1
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT $2 OFFSET $3`,
    [accountId, limit, offset],
  );
  return rows;
}

/** The account whose email the buyer may see, or `null` when no agent holds the request. */
function agentAccountOf(row: Row): string | null {
  const status = buyerStatusOf(row.status);
  return status === 'agent_accepted' || status === 'under_contract' ? row.agent_account_id : null;
}

/** One page, newest first. The listing cards and the agent emails are one lookup each. */
export async function listBuyerRequests(
  pool: ReadClient,
  contacts: ContactsClient,
  accountId: string,
  limit: number,
  offset: number,
): Promise<BuyerRequest[]> {
  const rows = await findRows(pool, accountId, limit, offset);
  const agentAccounts = rows.map(agentAccountOf).filter((id): id is string => id !== null);
  const [cards, found] = await Promise.all([
    findListingCardsByIds(pool, [...new Set(rows.map((row) => row.listing_id))]),
    contacts.lookup(agentAccounts),
  ]);

  return rows.map((row) => {
    const agentAccount = agentAccountOf(row);
    const email = agentAccount === null ? null : (found.get(agentAccount)?.email ?? null);
    const agent: BuyerRequestAgent | null =
      email === null
        ? null
        : ({
            name: row.agent_name,
            licenceNumber: row.licence_number,
            licenceStates: row.licence_states,
            brokerage: row.brokerage,
            email,
          } as BuyerRequestAgent);
    return buyerRequestSchema.parse({
      id: row.id,
      kind: row.kind,
      sentAt: row.created_at.toISOString(),
      message: row.message,
      listing: cards.get(row.listing_id) ?? null,
      status: buyerStatusOf(row.status),
      unreadMessages: Number(row.unread_messages),
      agent,
    });
  });
}
