/**
 * @module services/commercial-proposal/proposal-list
 *
 * The list operation of the proposal service (HOS-3291): the page read by the
 * model, with each status computed by `resolveProposalStatus`.
 */

import type { DrizzleClient, ProposalListRow } from '@repo/db';
import {
    type CommercialProposalAdminSearch,
    type CommercialProposalListItem,
    CommercialProposalListItemSchema,
    type DirectEmailRecipientStatusEnum
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { resolveProposalSendStatus } from './proposal-send-status.js';
import { type ProposalStatusVersion, resolveProposalStatus } from './proposal-status.js';

/** One page of the list, in the shape of the admin lists. */
export interface CommercialProposalListPage {
    readonly items: readonly CommercialProposalListItem[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
}

/** Turns a stored row into what staff reads. */
function toListItem({
    row,
    now
}: {
    readonly row: ProposalListRow;
    readonly now: Date;
}): CommercialProposalListItem {
    const versions: ProposalStatusVersion[] = [
        {
            versionNumber: row.versionNumber,
            status: row.versionStatus,
            validUntil: row.versionStatus === 'ISSUED' ? row.validUntil : null
        }
    ];
    if (row.issuedVersionNumber !== null && row.versionStatus === 'DRAFT') {
        versions.push({
            versionNumber: row.issuedVersionNumber,
            status: 'ISSUED',
            validUntil: row.validUntil
        });
    }
    const { status, showsOutcome } = resolveProposalStatus({
        proposal: { agreementId: row.agreementId, erasedAt: row.erasedAt, outcome: row.outcome },
        versions,
        now
    });

    return CommercialProposalListItemSchema.parse({
        id: row.id,
        number: row.number,
        status,
        showsOutcome,
        recipientName: row.recipientName,
        recipientEmail: row.recipientEmail,
        recipientCompany: row.recipientCompany,
        verticals: row.verticals,
        amountMinor: row.amountMinor,
        currency: row.currency,
        cycle: row.cycle,
        versionNumber: row.versionNumber,
        validUntil: row.validUntil,
        lastSentAt: row.lastSentAt,
        lastSendStatus:
            row.lastSendStatus === null
                ? null
                : resolveProposalSendStatus({
                      status: row.lastSendStatus as DirectEmailRecipientStatusEnum,
                      errorMessage: row.lastSendError
                  }),
        erasedAt: row.erasedAt,
        updatedAt: row.updatedAt
    });
}

/**
 * Reads one page of the list. The clock is read once, so the SQL filter and the
 * status shown use the same day.
 *
 * @param input.deps - The service's collaborators
 * @param input.query - Page and filters
 * @param input.tx - Optional transaction
 * @returns The page
 */
export async function readProposalPage({
    deps,
    query,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly query: CommercialProposalAdminSearch;
    readonly tx?: DrizzleClient;
}): Promise<CommercialProposalListPage> {
    const now = deps.clock();
    const { page, pageSize, status, q } = query;
    const { rows, total } = await deps.listModel.findPage({
        page,
        pageSize,
        status,
        q,
        today: getLocalDateString({ instant: now }),
        tx
    });
    return { items: rows.map((row) => toListItem({ row, now })), total, page, pageSize };
}
