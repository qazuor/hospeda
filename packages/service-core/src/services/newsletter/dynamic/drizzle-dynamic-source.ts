import { getDb } from '@repo/db';
import {
    DynamicBlockConfigSchema,
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    PublicationStatusEnum
} from '@repo/schemas';
import { inArray } from 'drizzle-orm';
import type { ServiceContext } from '../../../types/index.js';
import { DynamicResolutionError } from './dynamic-resolution.error.js';
import type {
    DroppedItem,
    DynamicSourcePort,
    FetchCandidatesInput,
    PartnerPresencePort
} from './dynamic-source.port.js';
import { eligibleListingPredicate } from './eligible-listing.predicate.js';
import { getDynamicListingTable } from './listing-tables.js';
import { CARD_LOADERS, SOURCE_RESOLVERS } from './registries.js';
import { revalidateDynamicEntity } from './revalidate-dynamic-entity.js';

/** Read-only Drizzle adapter for mixed blocks and an injected site origin. */
export class DrizzleDynamicSource implements DynamicSourcePort {
    private readonly entityType?: NewsletterDynamicEntityTypeEnum;
    private readonly siteUrl: string;
    private readonly ctx?: ServiceContext;
    private readonly whatsNewPort?: DynamicSourcePort;
    private readonly partnerPresence?: PartnerPresencePort;

    /** Construct an adapter without opening a connection or reading environment values. */
    constructor(input: {
        readonly siteUrl: string;
        readonly entityType?: NewsletterDynamicEntityTypeEnum;
        readonly ctx?: ServiceContext;
        readonly whatsNewPort?: DynamicSourcePort;
        readonly partnerPresence?: PartnerPresencePort;
    }) {
        this.entityType = input.entityType;
        this.siteUrl = input.siteUrl;
        this.ctx = input.ctx;
        this.whatsNewPort = input.whatsNewPort;
        this.partnerPresence = input.partnerPresence;
    }

    /** Return the same composition bound to the dispatch transaction. */
    withTx(tx: NonNullable<ServiceContext['tx']>): DynamicSourcePort {
        return new DrizzleDynamicSource({
            siteUrl: this.siteUrl,
            entityType: this.entityType,
            ctx: { ...this.ctx, tx },
            whatsNewPort: this.whatsNewPort,
            partnerPresence: this.partnerPresence
        });
    }

    /** Fetch a stable ranked selection from the entity/source registry. */
    async fetchCandidates(input: FetchCandidatesInput): Promise<readonly string[]> {
        const block = DynamicBlockConfigSchema.parse(input.block);
        const resolver = SOURCE_RESOLVERS[block.entityType][block.source];
        if (resolver === 'external' && this.whatsNewPort) {
            return this.whatsNewPort.fetchCandidates(input);
        }
        if (this.entityType && block.entityType !== this.entityType)
            throw new DynamicResolutionError({ code: 'DYNAMIC_ENTITY_TYPE_MISMATCH' });
        if (!resolver || resolver === 'external')
            throw new DynamicResolutionError({ code: 'SOURCE_NOT_SUPPORTED_FOR_ENTITY' });
        return resolver({ ...input, block, ctx: this.ctx, partnerPresence: this.partnerPresence });
    }

    /** Preserve incoming order while removing items that no longer satisfy the shared predicate. */
    async revalidate(input: Parameters<DynamicSourcePort['revalidate']>[0]) {
        const block = DynamicBlockConfigSchema.parse(input.block);
        if (block.entityType === NewsletterDynamicEntityTypeEnum.WHATS_NEW && this.whatsNewPort) {
            return this.whatsNewPort.revalidate(input);
        }
        if (this.entityType && block.entityType !== this.entityType)
            throw new DynamicResolutionError({ code: 'DYNAMIC_ENTITY_TYPE_MISMATCH' });
        if (
            block.entityType === NewsletterDynamicEntityTypeEnum.POST ||
            block.entityType === NewsletterDynamicEntityTypeEnum.EVENT ||
            block.entityType === NewsletterDynamicEntityTypeEnum.PARTNER
        ) {
            return revalidateDynamicEntity({
                ...input,
                block,
                ctx: this.ctx,
                partnerPresence: this.partnerPresence
            });
        }
        if (!input.ids.length) return { validIds: [], dropped: [] };
        const db = this.ctx?.tx ?? getDb();
        const table = getDynamicListingTable(block);
        // One snapshot supplies both the eligibility decision and its diagnostic reason.
        const rows = await db
            .select({
                id: table.id,
                deletedAt: table.deletedAt,
                publicationStatus: table.publicationStatus,
                destinationId: table.destinationId,
                reviewsCount: table.reviewsCount,
                eligible: eligibleListingPredicate({ block })
            })
            .from(table)
            .where(inArray(table.id, [...input.ids]));
        const byId = new Map(rows.map((row) => [row.id, row]));
        const validIds: string[] = [];
        const dropped: DroppedItem[] = [];
        for (const id of new Set(input.ids)) {
            const row = byId.get(id);
            if (row?.eligible) {
                validIds.push(id);
                continue;
            }
            let reason: DroppedItem['reason'] = 'not_published';
            if (!row || row.deletedAt) reason = 'deleted';
            else if (row.publicationStatus === PublicationStatusEnum.PUBLISHED) {
                if (
                    block.source === NewsletterDynamicSourceEnum.TOP_RATED &&
                    row.reviewsCount < (block.params.minReviews ?? 3)
                ) {
                    reason = 'below_min_reviews';
                } else if (
                    block.params.destinationId &&
                    row.destinationId !== block.params.destinationId
                ) {
                    reason = 'destination_mismatch';
                }
            }
            dropped.push({ id, reason });
        }
        return { validIds, dropped };
    }

    /** Load the requested entity type's localized cards. */
    async loadCards(input: Parameters<DynamicSourcePort['loadCards']>[0]) {
        const entityType =
            input.entityType ?? this.entityType ?? NewsletterDynamicEntityTypeEnum.ACCOMMODATION;
        const loader = CARD_LOADERS[entityType];
        if (loader === 'external' && this.whatsNewPort) return this.whatsNewPort.loadCards(input);
        if (!loader || loader === 'external') {
            throw new DynamicResolutionError({ code: 'ENTITY_TYPE_NOT_ENABLED' });
        }
        return loader({
            ...input,
            siteUrl: this.siteUrl,
            ctx: this.ctx,
            partnerPresence: this.partnerPresence
        });
    }
}
