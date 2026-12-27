import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
    addonInstances,
    addonVersions,
    LIVE_SUBSCRIPTION_STATUSES,
    permanentGrants,
    permanentGrantVerticals,
    subscriptions
} from '../../schemas/vertical/index.ts';
import type { DrizzleClient } from '../../types.ts';

/** A live `PRINCIPAL` row (ordinary commitment or agreement child) in a requested vertical. */
export interface LiveSubscriptionRow {
    readonly id: string;
    readonly vertical: string | null;
    readonly status: string;
    readonly paymentMethod: string | null;
    readonly payerSubscriptionId: string | null;
}

/** A live permanent grant anchor covering one requested vertical. */
export interface LiveGrantRow {
    readonly grantId: string;
    readonly vertical: string;
}

/** A live complement addon, with the scope that decides whether it blocks. */
export interface ComplementAddonRow {
    readonly complementSubscriptionId: string;
    readonly status: string;
    readonly paymentMethod: string | null;
    readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
    readonly targetId: string | null;
}

/** The listing tables of each vertical that owns a listing (same map as the contract). */
const LISTING_TABLES = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
} as const;

/**
 * Transaction-scoped reads behind `findAgreementBlockers` (HOS-3397). Each source
 * is read with a single query (no N+1); the addon target verticals are resolved
 * with one batched read per target kind.
 */
export const agreementBlockersReads = {
    /** Live `PRINCIPAL` rows of the customer in the requested verticals. */
    async findLiveSubscriptions(input: {
        readonly userId: string;
        readonly verticals: readonly string[];
        readonly tx: DrizzleClient;
    }): Promise<readonly LiveSubscriptionRow[]> {
        if (input.verticals.length === 0) return [];
        return input.tx
            .select({
                id: subscriptions.id,
                vertical: subscriptions.vertical,
                status: subscriptions.status,
                paymentMethod: subscriptions.paymentMethod,
                payerSubscriptionId: subscriptions.payerSubscriptionId
            })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.userId, input.userId),
                    inArray(subscriptions.vertical, [...input.verticals]),
                    eq(subscriptions.class, 'PRINCIPAL'),
                    inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
                )
            );
    },

    /** Live (unrevoked) permanent grant anchors of the customer in the requested verticals. */
    async findLiveGrants(input: {
        readonly userId: string;
        readonly verticals: readonly string[];
        readonly tx: DrizzleClient;
    }): Promise<readonly LiveGrantRow[]> {
        if (input.verticals.length === 0) return [];
        return input.tx
            .select({
                grantId: permanentGrantVerticals.permanentGrantId,
                vertical: permanentGrantVerticals.vertical
            })
            .from(permanentGrantVerticals)
            .innerJoin(
                permanentGrants,
                eq(permanentGrants.id, permanentGrantVerticals.permanentGrantId)
            )
            .where(
                and(
                    eq(permanentGrants.beneficiaryUserId, input.userId),
                    inArray(permanentGrantVerticals.vertical, [...input.verticals]),
                    isNull(permanentGrants.revokedAt)
                )
            );
    },

    /** Live complement addons of the customer, with the scope of their anchored version. */
    async findLiveComplementAddons(input: {
        readonly userId: string;
        readonly tx: DrizzleClient;
    }): Promise<readonly ComplementAddonRow[]> {
        return input.tx
            .select({
                complementSubscriptionId: subscriptions.id,
                status: subscriptions.status,
                paymentMethod: subscriptions.paymentMethod,
                scopeType: addonVersions.scopeType,
                targetId: addonInstances.targetId
            })
            .from(addonInstances)
            .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
            .innerJoin(subscriptions, eq(subscriptions.id, addonInstances.complementSubscriptionId))
            .where(
                and(
                    eq(addonInstances.ownerId, input.userId),
                    inArray(addonInstances.status, ['PENDING_AUTHORIZATION', 'ACTIVE']),
                    eq(subscriptions.class, 'COMPLEMENTO'),
                    inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
                )
            );
    },

    /** The vertical of each target subscription, by id. */
    async findSubscriptionVerticals(input: {
        readonly ids: readonly string[];
        readonly tx: DrizzleClient;
    }): Promise<Map<string, string>> {
        const map = new Map<string, string>();
        if (input.ids.length === 0) return map;
        const rows = await input.tx
            .select({ id: subscriptions.id, vertical: subscriptions.vertical })
            .from(subscriptions)
            .where(inArray(subscriptions.id, [...input.ids]));
        for (const row of rows) if (row.vertical !== null) map.set(row.id, row.vertical);
        return map;
    },

    /** The vertical of each target listing, by id (across the three listing tables). */
    async findListingVerticals(input: {
        readonly ids: readonly string[];
        readonly tx: DrizzleClient;
    }): Promise<Map<string, string>> {
        const map = new Map<string, string>();
        if (input.ids.length === 0) return map;
        const branches = Object.entries(LISTING_TABLES).map(
            ([vertical, tableName]) => sql`
                SELECT ${vertical}::text AS vertical, id
                FROM ${sql.identifier(tableName)}
                WHERE id = ANY(${sql.param([...input.ids])}::uuid[]) AND deleted_at IS NULL`
        );
        const result = await input.tx.execute<{ id: string; vertical: string }>(
            sql`${sql.join(branches, sql` UNION ALL `)}`
        );
        for (const row of result.rows) map.set(String(row.id), String(row.vertical));
        return map;
    },

    /** The live `ACUERDO` payer of one version, if any (`uq_subscription_live_payer_per_version`). */
    async findLivePayerIdForVersion(input: {
        readonly versionId: string;
        readonly tx: DrizzleClient;
    }): Promise<string | null> {
        const [row] = await input.tx
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.agreementVersionId, input.versionId),
                    eq(subscriptions.class, 'ACUERDO'),
                    inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
                )
            )
            .limit(1);
        return row?.id ?? null;
    },

    /** The customer's own `ACUERDO` payers currently in `CANCEL_SCHEDULED`. */
    async findCancelScheduledPayerIds(input: {
        readonly userId: string;
        readonly tx: DrizzleClient;
    }): Promise<readonly string[]> {
        const rows = await input.tx
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.userId, input.userId),
                    eq(subscriptions.class, 'ACUERDO'),
                    eq(subscriptions.status, 'CANCEL_SCHEDULED')
                )
            );
        return rows.map((row) => row.id);
    }
};
