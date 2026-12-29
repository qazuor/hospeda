/**
 * @module models/commercial-proposal/commercial-proposal-list.model
 *
 * The list of commercial proposals (HOS-3291, spec section 8.1): one row per
 * proposal with its latest version, its latest issued version and its last
 * email, in one query that never loads the content snapshot whole. Only a page
 * past the end costs a second query, for the total.
 *
 * The status filter repeats in SQL the precedence of `resolveProposalStatus`,
 * with today's Argentine date passed as a parameter. The search text never
 * reaches a log.
 */

import type { CommercialProposalStatus } from '@repo/schemas';
import {
    and,
    count,
    desc,
    eq,
    gte,
    isNotNull,
    isNull,
    lt,
    ne,
    or,
    type SQL,
    sql
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
    commercialProposals,
    commercialProposalVersions
} from '../../schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import { directEmailMessages } from '../../schemas/direct-email/direct_email_message.dbschema.ts';
import { directEmailRecipients } from '../../schemas/direct-email/direct_email_recipient.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { safeIlike } from '../../utils/drizzle-helpers.ts';
import { runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposalList';

/** Largest value of the `integer` column `number`. */
const MAX_NUMBER = 2_147_483_647;

/** A proposal number as people write it: `42`, `0042` or `P-0042`. */
const NUMBER_PATTERN = /^(?:p-?)?(\d+)$/i;

/** The newest version of a proposal, draft or issued. */
const latest = alias(commercialProposalVersions, 'latest_version');
/** The newest issued version of a proposal. */
const issued = alias(commercialProposalVersions, 'issued_version');
/** The newest email of any version of a proposal. */
const lastSend = alias(directEmailMessages, 'last_send');

/** Input of {@link CommercialProposalListModel.findPage}. */
export interface FindProposalPageInput {
    readonly page: number;
    readonly pageSize: number;
    readonly status?: CommercialProposalStatus;
    /** Name, company, email or number. */
    readonly q?: string;
    /** Today in Argentina, `YYYY-MM-DD`: decides what is expired. */
    readonly today: string;
    readonly tx?: DrizzleClient;
}

/**
 * The SQL form of each derived status, with the precedence of
 * `resolveProposalStatus`: a converted proposal matches `CONVERTED` alone.
 */
function statusCondition(status: CommercialProposalStatus, today: string): SQL | undefined {
    const open = and(isNull(commercialProposals.agreementId), isNull(commercialProposals.erasedAt));
    const live = and(open, ne(latest.status, 'DRAFT'));
    const unanswered = and(live, isNull(commercialProposals.outcome));
    switch (status) {
        case 'CONVERTED':
            return isNotNull(commercialProposals.agreementId);
        case 'ERASED':
            return isNotNull(commercialProposals.erasedAt);
        case 'DRAFT':
            return and(open, eq(latest.status, 'DRAFT'));
        case 'ACCEPTED':
        case 'REJECTED':
            return and(live, eq(commercialProposals.outcome, status));
        case 'EXPIRED':
            return and(unanswered, lt(issued.validUntil, today));
        case 'ISSUED':
            return and(unanswered, or(isNull(issued.validUntil), gte(issued.validUntil, today)));
    }
}

/** Matches the latest recipient, or the proposal number when `q` is one. */
function searchCondition(q: string): SQL | undefined {
    const digits = NUMBER_PATTERN.exec(q)?.[1];
    const number = digits === undefined ? undefined : Number(digits);
    return or(
        safeIlike(latest.recipientName, q),
        safeIlike(latest.recipientCompany, q),
        safeIlike(latest.recipientEmail, q),
        number !== undefined && number <= MAX_NUMBER
            ? eq(commercialProposals.number, number)
            : undefined
    );
}

/** Reads the list of commercial proposals. */
export class CommercialProposalListModel {
    /**
     * One page of proposals, newest first.
     *
     * @param input - Page, filters, today's Argentine date and an optional transaction
     * @returns The rows of the page and the total of the filtered list
     * @throws DbError if a query fails
     */
    async findPage({ page, pageSize, status, q, today, tx }: FindProposalPageInput) {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findPage',
            ids: { page, pageSize, status },
            tx,
            query: async (client) => {
                const term = q?.trim();
                const where = and(
                    status === undefined ? undefined : statusCondition(status, today),
                    term ? searchCondition(term) : undefined
                );
                const latestJoin = sql`${latest.id} = (
                    SELECT v.id FROM ${commercialProposalVersions} v
                    WHERE v.proposal_id = ${commercialProposals.id}
                    ORDER BY v.version_number DESC LIMIT 1
                )`;
                const issuedJoin = sql`${issued.id} = (
                    SELECT v.id FROM ${commercialProposalVersions} v
                    WHERE v.proposal_id = ${commercialProposals.id} AND v.status = 'ISSUED'
                    ORDER BY v.version_number DESC LIMIT 1
                )`;

                const rows = await client
                    .select({
                        id: commercialProposals.id,
                        number: commercialProposals.number,
                        outcome: commercialProposals.outcome,
                        erasedAt: commercialProposals.erasedAt,
                        agreementId: commercialProposals.agreementId,
                        updatedAt: commercialProposals.updatedAt,
                        versionNumber: latest.versionNumber,
                        versionStatus: latest.status,
                        recipientName: latest.recipientName,
                        recipientEmail: latest.recipientEmail,
                        recipientCompany: latest.recipientCompany,
                        amountMinor: latest.amountMinor,
                        currency: latest.currency,
                        cycle: latest.cycle,
                        verticals: sql<string[]>`ARRAY(
                            SELECT t.line ->> 'vertical'
                            FROM jsonb_array_elements(${latest.content} -> 'lines')
                                WITH ORDINALITY AS t(line, position)
                            ORDER BY t.position
                        )`,
                        issuedVersionNumber: issued.versionNumber,
                        validUntil: issued.validUntil,
                        lastSentAt: lastSend.createdAt,
                        lastSendStatus: directEmailRecipients.status,
                        lastSendError: directEmailRecipients.errorMessage,
                        // Counted before LIMIT, so the page carries the filtered total.
                        total: sql<number>`count(*) OVER ()`.mapWith(Number)
                    })
                    .from(commercialProposals)
                    .innerJoin(latest, latestJoin)
                    .leftJoin(issued, issuedJoin)
                    .leftJoin(
                        lastSend,
                        sql`${lastSend.id} = (
                            SELECT m.id FROM ${directEmailMessages} m
                            JOIN ${commercialProposalVersions} v
                                ON v.id = m.commercial_proposal_version_id
                            WHERE v.proposal_id = ${commercialProposals.id}
                            ORDER BY m.created_at DESC, m.id DESC LIMIT 1
                        )`
                    )
                    // One recipient at most: the proposal's own, else the latest
                    // sent. Without this the join would repeat the proposal.
                    .leftJoin(
                        directEmailRecipients,
                        sql`${directEmailRecipients.id} = (
                            SELECT r.id FROM ${directEmailRecipients} r
                            JOIN ${commercialProposalVersions} v
                                ON v.id = ${lastSend.commercialProposalVersionId}
                            WHERE r.message_id = ${lastSend.id}
                            ORDER BY (lower(r.email) = lower(v.recipient_email)) DESC,
                                r.sent_at DESC NULLS LAST, r.id DESC
                            LIMIT 1
                        )`
                    )
                    .where(where)
                    .orderBy(desc(commercialProposals.number))
                    .limit(pageSize)
                    .offset((page - 1) * pageSize);

                const first = rows[0];
                if (first) return { rows, total: first.total };
                if (page === 1) return { rows, total: 0 };

                // A page past the end has no row to carry the total.
                const [totals] = await client
                    .select({ total: count() })
                    .from(commercialProposals)
                    .innerJoin(latest, latestJoin)
                    .leftJoin(issued, issuedJoin)
                    .where(where);

                return { rows, total: totals?.total ?? 0 };
            }
        });
    }
}

/** One row of {@link CommercialProposalListModel.findPage}. */
export type ProposalListRow = Awaited<
    ReturnType<CommercialProposalListModel['findPage']>
>['rows'][number];
