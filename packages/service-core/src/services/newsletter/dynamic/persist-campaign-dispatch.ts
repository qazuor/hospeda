import { newsletterCampaignDeliveries, newsletterCampaigns } from '@repo/db';
import { DynamicBlockConfigSchema, ServiceErrorCode } from '@repo/schemas';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { ServiceContext } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { withServiceTransaction } from '../../../utils/transaction.js';
import type { ResolvedNewsletterContent } from './campaign-content.js';
import { findDynamicEntityTable } from './dynamic-entity-tables.js';
import type { DynamicSourcePort } from './dynamic-source.port.js';
import { eligibleListingPredicate } from './eligible-listing.predicate.js';
import { findDynamicListingTable } from './listing-tables.js';

async function assertPinnedListings(input: {
    readonly tx: NonNullable<ServiceContext['tx']>;
    readonly content: ResolvedNewsletterContent;
    readonly dynamicSourcePort?: DynamicSourcePort;
    readonly resolvedAt: Date;
}) {
    for (const node of input.content.doc.content) {
        if (node.type !== 'dynamicBlock') continue;
        const block = DynamicBlockConfigSchema.parse(JSON.parse(String(node.attrs?.config)));
        const table = findDynamicListingTable(block);
        const entityTable = table ? null : findDynamicEntityTable(block);
        // The static catalog is revalidated by its port before this transaction.
        if (!table && !entityTable) continue;
        const selection = input.content.blocks.find(({ blockKey }) => blockKey === block.blockKey);
        if (!selection || selection.hidden || !selection.itemIds.length) continue;
        const ids = [...new Set(selection.itemIds)];
        if (table) {
            const eligible = await input.tx
                .select({ id: table.id })
                .from(table)
                .where(and(inArray(table.id, ids), eligibleListingPredicate({ block })));
            if (eligible.length === ids.length) continue;
        } else {
            const port = input.dynamicSourcePort?.withTx?.(input.tx);
            if (!port) continue;
            const { validIds } = await port.revalidate({ block, ids, now: input.resolvedAt });
            if (validIds.length === ids.length) continue;
        }
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Pinned newsletter content is no longer eligible',
            undefined,
            'DYNAMIC_SELECTION_STALE'
        );
    }
}

/** Atomically freeze resolved content and create the deliveries that consume it. */
export async function persistCampaignDispatch(input: {
    readonly campaignId: string;
    readonly expectedUpdatedAt: Date;
    readonly ignoreSoftCap?: boolean;
    readonly assertOwnership: (runId: string | null) => void;
    readonly resolveAudience: (input: { ctx: ServiceContext; runId: string | null }) => Promise<{
        readonly eligibleIds: readonly string[];
        readonly softCappedCount: number;
    }>;
    readonly attributionSlug: string;
    readonly resolution:
        | { readonly content: ResolvedNewsletterContent | null }
        | { readonly error: unknown };
    readonly resolvedAt: Date;
    readonly dynamicSourcePort?: DynamicSourcePort;
}) {
    return withServiceTransaction(async ({ tx }) => {
        if (!tx) throw new Error('Campaign dispatch requires a transaction');
        // Serialize newsletter reservations across campaigns and workers. The queue runs after commit.
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended('hospeda:newsletter-audience-reservation', 0))`
        );
        const [draft] = await tx
            .select({ runId: newsletterCampaigns.runId, updatedAt: newsletterCampaigns.updatedAt })
            .from(newsletterCampaigns)
            .where(
                and(
                    eq(newsletterCampaigns.id, input.campaignId),
                    eq(newsletterCampaigns.status, 'draft'),
                    isNull(newsletterCampaigns.deletedAt)
                )
            )
            .for('update');
        if (!draft) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'Campaign is not sendable',
                undefined,
                'CAMPAIGN_NOT_SENDABLE'
            );
        }
        input.assertOwnership(draft.runId);
        if (draft.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'Campaign draft changed during dispatch. Reload it before sending.',
                undefined,
                'CAMPAIGN_DRAFT_CHANGED'
            );
        }
        const { eligibleIds, softCappedCount } = await input.resolveAudience({
            ctx: { tx },
            runId: draft.runId
        });
        if (eligibleIds.length === 0) return { deliveryIds: [], softCappedCount };
        if ('error' in input.resolution) throw input.resolution.error;
        const resolvedBodyJson = input.resolution.content;
        if (draft.runId && resolvedBodyJson) {
            await assertPinnedListings({
                tx,
                content: resolvedBodyJson,
                dynamicSourcePort: input.dynamicSourcePort,
                resolvedAt: input.resolvedAt
            });
        }
        const inserted = await tx
            .insert(newsletterCampaignDeliveries)
            .values(
                eligibleIds.map((subscriberId) => ({
                    campaignId: input.campaignId,
                    subscriberId,
                    channel: 'email',
                    status: 'pending' as const
                }))
            )
            .onConflictDoNothing()
            .returning({ id: newsletterCampaignDeliveries.id });
        const [dispatched] = await tx
            .update(newsletterCampaigns)
            .set({
                status: 'sending',
                sentAt: new Date(),
                totalRecipients: inserted.length,
                totalSoftcapped: softCappedCount,
                softCapIgnored: draft.runId === null && input.ignoreSoftCap === true,
                attributionSlug: input.attributionSlug,
                ...(resolvedBodyJson
                    ? {
                          resolvedBodyJson,
                          resolvedAt: input.resolvedAt
                      }
                    : {}),
                updatedAt: new Date()
            })
            .where(
                and(
                    eq(newsletterCampaigns.id, input.campaignId),
                    eq(newsletterCampaigns.status, 'draft')
                )
            )
            .returning({ id: newsletterCampaigns.id });
        if (!dispatched) throw new Error('Campaign lost its dispatch transition');
        return { deliveryIds: inserted.map(({ id }) => id), softCappedCount };
    });
}
