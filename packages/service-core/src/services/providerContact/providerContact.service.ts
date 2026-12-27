/**
 * Directory provider contact attempts (HOS-920, delivered by HOS-2187).
 *
 * A signed-in directory viewer who follows a provider's outbound contact link
 * (phone, WhatsApp, web or email) is one "contact attempt". Opening the contact
 * dialog is NOT one: the web emits this only for the outbound anchor.
 *
 * Deliberately NOT a `BaseCrudService`: rows are append-only telemetry in
 * `entity_interactions` (`HOST_TRADE`, `PROVIDER_CONTACT_CLICK`). The route owns
 * the permission gate (`HOST_TRADE_VIEW`); this service owns the data rules.
 *
 * ## Silent towards the caller
 *
 * An unknown, inactive, revoked or deleted provider, the provider's own tap and
 * a DB error all come back as `recorded: false` with a `reason` the route logs
 * and never surfaces.
 *
 * @module services/providerContact/providerContact.service
 */

import { EntityInteractionModel, HostTradeModel } from '@repo/db';
import {
    EntityInteractionKindEnum,
    EntityTypeEnum,
    type ProviderContactStats
} from '@repo/schemas';
import type { ServiceConfig } from '../../types';

/** Why a provider contact attempt was not recorded. Never exposed over HTTP. */
export type ProviderContactDropReason =
    | 'PROVIDER_NOT_FOUND'
    | 'PROVIDER_INACTIVE'
    | 'OWNER_INTERACTION'
    | 'DB_ERROR';

/**
 * Upper bound for the owner-scoped provider read (HOS-3963). Beyond this bound
 * `findAllRows` fails loud instead of capping the public counter silently.
 */
const OWNER_TRADES_MAX_ROWS = 2000;

/** Typed result of {@link ProviderContactService.recordContactClick}. */
export interface RecordProviderContactResult {
    readonly recorded: boolean;
    readonly reason?: ProviderContactDropReason;
}

/** Input of {@link ProviderContactService.recordContactClick}. */
export interface RecordProviderContactInput {
    /** UUID of the directory provider (`host_trades.id`). */
    readonly providerId: string;
    /** Authenticated viewer. Used only to drop the provider's own taps. */
    readonly actorUserId: string;
    /** Server-derived pseudonymous account key (never the user id). */
    readonly accountKey: string;
}

/** Records and reads provider contact attempts. */
export class ProviderContactService {
    private modelLazy: EntityInteractionModel | undefined;
    private tradeModelLazy: HostTradeModel | undefined;
    private readonly overrides: { model?: EntityInteractionModel; tradeModel?: HostTradeModel };
    private readonly logger: ServiceConfig['logger'];

    /** Models resolve lazily so a suite that mocks `@repo/db` can still import this module. */
    constructor(
        ctx: ServiceConfig & { model?: EntityInteractionModel; tradeModel?: HostTradeModel } = {}
    ) {
        this.overrides = {
            ...(ctx.model ? { model: ctx.model } : {}),
            ...(ctx.tradeModel ? { tradeModel: ctx.tradeModel } : {})
        };
        this.logger = ctx.logger;
    }

    private get model(): EntityInteractionModel {
        this.modelLazy ??= this.overrides.model ?? new EntityInteractionModel();
        return this.modelLazy;
    }

    private get tradeModel(): HostTradeModel {
        this.tradeModelLazy ??= this.overrides.tradeModel ?? new HostTradeModel();
        return this.tradeModelLazy;
    }

    /**
     * Records one contact attempt, or drops it silently. Repeated taps by the
     * same account within a 30-minute bucket are stored but counted once (the
     * established query-time dedup).
     *
     * @param input - See {@link RecordProviderContactInput}.
     * @returns `{ recorded: true }`, or `{ recorded: false, reason }`. Never throws.
     */
    public async recordContactClick(
        input: RecordProviderContactInput
    ): Promise<RecordProviderContactResult> {
        try {
            const trade = await this.tradeModel.findOne({ id: input.providerId });
            if (!trade || trade.deletedAt) {
                return { recorded: false, reason: 'PROVIDER_NOT_FOUND' };
            }
            if (!trade.isActive || trade.revokedAt) {
                return { recorded: false, reason: 'PROVIDER_INACTIVE' };
            }
            if (trade.ownerUserId && trade.ownerUserId === input.actorUserId) {
                return { recorded: false, reason: 'OWNER_INTERACTION' };
            }
            await this.model.insertInteraction({
                entityType: EntityTypeEnum.HOST_TRADE,
                entityId: input.providerId,
                kind: EntityInteractionKindEnum.PROVIDER_CONTACT_CLICK,
                visitorHash: input.accountKey
            });
            return { recorded: true };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger?.error(
                { providerId: input.providerId },
                `Provider contact capture failed: ${message}`
            );
            return { recorded: false, reason: 'DB_ERROR' };
        }
    }

    /**
     * The total contact attempts of the caller's OWN provider listings, bound to
     * `owner_user_id`. A caller who owns none gets `{ total: 0, measuredSince: null }`
     * from the model, and the route turns "owns nothing" into a 404 before this.
     *
     * @param input.ownerUserId - The authenticated provider.
     * @param input.now - Optional instant (tests).
     * @returns The lifetime-to-date total and the first-recorded instant.
     */
    public async getOwnerContactStats(input: {
        readonly ownerUserId: string;
        readonly now?: Date;
    }): Promise<ProviderContactStats | null> {
        // The owner's provider set is bounded, so read it whole instead of
        // letting the default page size cap the counter at 20 (HOS-3963);
        // `findAllRows` has no soft-delete default, so the condition is explicit.
        const owned = await this.tradeModel.findAllRows({
            where: { ownerUserId: input.ownerUserId, deletedAt: null },
            maxRows: OWNER_TRADES_MAX_ROWS
        });
        const ids = owned.map((trade) => trade.id);
        if (ids.length === 0) return null;
        const [total, start] = await Promise.all([
            this.model.getLifetimeContactTotal({
                entityType: EntityTypeEnum.HOST_TRADE,
                kind: EntityInteractionKindEnum.PROVIDER_CONTACT_CLICK,
                entityIds: ids,
                ...(input.now ? { now: input.now } : {})
            }),
            this.model.getMeasurementStart({
                entityType: EntityTypeEnum.HOST_TRADE,
                kind: EntityInteractionKindEnum.PROVIDER_CONTACT_CLICK
            })
        ]);
        return { total, measuredSince: start ? start.toISOString() : null };
    }
}
