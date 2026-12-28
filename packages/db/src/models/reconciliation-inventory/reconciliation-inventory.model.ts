import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    type DomainEventActorType,
    domainEvent
} from '../../schemas/domain-event/domain_event.dbschema.ts';
import { addonInstances } from '../../schemas/vertical/addon-product.dbschema.ts';
import {
    type InsertProviderLink,
    providerLinks,
    type SelectProviderLink
} from '../../schemas/vertical/provider-link.dbschema.ts';
import { reconciliationSweepRuns } from '../../schemas/vertical/reconciliation-sweep-run.dbschema.ts';
import {
    LIVE_SUBSCRIPTION_STATUSES,
    type SelectSubscription,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Input for one keyset page of subscriptions with provider links. */
export interface ListSweepInventoryPageInput {
    readonly afterSubscriptionId?: string;
    readonly cycleId?: string;
    /** Rows this slice already gave up on (their stamp failed), so they cannot loop the page query. */
    readonly excludeSubscriptionIds?: readonly string[];
    readonly limit: number;
    readonly tx?: DrizzleClient;
}

/** Input for one read-only keyset page of live addon instance identifiers. */
export interface ListLiveAddonInstanceIdsPageInput {
    /** Exclusive addon instance id cursor. */
    readonly afterInstanceId?: string;
    /** Maximum number of identifiers to return. */
    readonly limit: number;
    /** Optional read-only transaction client. */
    readonly tx?: DrizzleClient;
}

/** The sole selected column of a live addon instance inventory row. */
export interface LiveAddonInstanceIdRow {
    readonly id: string;
}

/** One owned subscription and the provider identifier used to read it. */
export interface SweepInventoryRow {
    readonly subscription: SelectSubscription;
    readonly providerLink: SelectProviderLink;
}

/** The domain event type that records our decision to cancel a preapproval (AC:B11:6). */
export const CANCELLATION_DECIDED_EVENT = 'subscription.provider_cancellation_decided' as const;

/** Terminal subscription states (B11 §3: `CANCELLED`, `ABANDONED`, `CHARGE_DECLINED`). */
export const TERMINAL_SUBSCRIPTION_STATUSES = [
    'CANCELLED',
    'ABANDONED',
    'CHARGE_DECLINED'
] as const;

/** Our recorded decision to cancel one subscription's preapproval. */
export interface CancellationDecision {
    readonly eventId: string;
    /** The transition code that decided the cancellation (the event's `reason`). */
    readonly transition: string;
    /** The instant of that transition (the event's `occurred_at`). */
    readonly decidedAt: Date;
    /** Who decided it (the event's `actor_type`): S12 reads the agreement's end reason from it. */
    readonly actorType: DomainEventActorType;
}

/** Input for one keyset page of the cancellation-retry population. */
export interface ListCancellationRetryPageInput {
    readonly afterSubscriptionId?: string;
    /** Include live S11 scheduled cancellations for the frequent notice-settled retry only. */
    readonly includeScheduled?: boolean;
    readonly limit: number;
    readonly unconfirmedOnly?: boolean;
    /** Only rows whose most recent decision was recorded at or after this instant (HOS-1955). */
    readonly decidedSince?: Date;
    readonly tx?: DrizzleClient;
}

/** One eligible linked subscription with its most recent cancellation decision. */
export interface CancellationRetryRow extends SweepInventoryRow {
    readonly decision: CancellationDecision;
}

/** Input to read the most recent cancellation decision of one subscription. */
export interface FindCancellationDecisionInput {
    readonly subscriptionId: string;
    readonly tx?: DrizzleClient;
}

/** Input to find a provider link by its provider-scoped identifier. */
export interface FindLinkByProviderIdInput {
    readonly provider: InsertProviderLink['provider'];
    readonly providerId: string;
    readonly tx?: DrizzleClient;
}

/** Input to lock one subscription while checking or creating its link. */
export interface LockSubscriptionForLinkInput {
    readonly subscriptionId: string;
    readonly tx: DrizzleClient;
}

/** A locked subscription and its optional existing provider link. */
export interface LockedSubscriptionForLink {
    readonly subscription: SelectSubscription;
    readonly providerLink: SelectProviderLink | null;
}

/** Input to insert the provider link that completes a re-link. */
export interface InsertReconciliationProviderLinkInput {
    readonly subscriptionId: string;
    readonly provider: InsertProviderLink['provider'];
    readonly providerId: string;
    readonly tx?: DrizzleClient;
}

/** Input to create a receipt tombstone inside the caller's transaction. */
export interface InsertReceiptTombstoneInput {
    readonly tx: DrizzleClient;
}

/** Read-only inventory and narrow link persistence used by reconciliation. */
export class ReconciliationInventoryModel {
    /**
     * Lists PENDING_AUTHORIZATION and ACTIVE addon instance ids for the fourth zero-call check.
     * Uses an exclusive id cursor, ascending id order and the requested page limit. The query
     * selects only the id and does not lock rows; callers may use a read-only transaction.
     *
     * @param input Page limit, optional exclusive id cursor and optional read-only client.
     * @returns Matching instance ids in ascending order, at most `input.limit` rows.
     */
    async listLiveAddonInstanceIdsPage(
        input: ListLiveAddonInstanceIdsPageInput
    ): Promise<ReadonlyArray<LiveAddonInstanceIdRow>> {
        const db = input.tx ?? getDb();
        return db
            .select({ id: addonInstances.id })
            .from(addonInstances)
            .where(
                and(
                    inArray(addonInstances.status, ['PENDING_AUTHORIZATION', 'ACTIVE']),
                    ...(input.afterInstanceId ? [gt(addonInstances.id, input.afterInstanceId)] : [])
                )
            )
            .orderBy(addonInstances.id)
            .limit(input.limit);
    }

    /**
     * Lists keyset-paginated linked PRINCIPAL, COMPLEMENTO and ACUERDO rows in live states. The
     * children of an agreement and a MANUAL payer have no provider link, so they never appear.
     * Terminal rows return through the exception queries, starting with
     * {@link ReconciliationInventoryModel.listCancellationRetryPage}; a receipt
     * tombstone is LAPIDA and enters through exception 4. INNER JOIN excludes rows without a
     * provider id to read; a creation without a response belongs to HOS-1610's creation sweep.
     */
    async listSweepInventoryPage(
        input: ListSweepInventoryPageInput
    ): Promise<ReadonlyArray<SweepInventoryRow>> {
        const db = input.tx ?? getDb();
        const cycleStartedAt = db
            .select({ cycleStartedAt: reconciliationSweepRuns.cycleStartedAt })
            .from(reconciliationSweepRuns)
            .where(eq(reconciliationSweepRuns.id, input.cycleId ?? ''))
            .limit(1);
        return db
            .select({ subscription: subscriptions, providerLink: providerLinks })
            .from(subscriptions)
            .innerJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
            .where(
                and(
                    inArray(subscriptions.class, ['PRINCIPAL', 'COMPLEMENTO', 'ACUERDO']),
                    inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES),
                    input.excludeSubscriptionIds && input.excludeSubscriptionIds.length > 0
                        ? notInArray(subscriptions.id, [...input.excludeSubscriptionIds])
                        : undefined,
                    input.cycleId === undefined
                        ? input.afterSubscriptionId === undefined
                            ? undefined
                            : gt(subscriptions.id, input.afterSubscriptionId)
                        : or(
                              isNull(subscriptions.lastSweptAt),
                              lt(subscriptions.lastSweptAt, cycleStartedAt)
                          )
                )
            )
            .orderBy(
                ...(input.cycleId === undefined
                    ? [asc(subscriptions.id)]
                    : [sql`${subscriptions.lastSweptAt} ASC NULLS FIRST`, asc(subscriptions.id)])
            )
            .limit(input.limit);
    }

    /**
     * The population of exceptions 1 and 4 (AC:B11:6): only one of OUR transitions that sent the
     * cancellation records the decision, so a terminal row from the mirror or from S17, or the
     * tombstone of a probe, does not enter. Returns terminal rows (any class) with a provider link
     * and at least one `subscription.provider_cancellation_decided` event, each with its most
     * recent decision. With `includeScheduled`, it also includes S11 `CANCEL_SCHEDULED` rows for
     * the frequent notice-settled retry; callers still verify the notice state before retrying.
     * Keyset by `subscription.id` ascending, like `listSweepInventoryPage`; the decision lookup
     * rides `domain_event_entity_idx` (entity_type, entity_id, occurred_at). `decidedSince` limits
     * the most recent decision by its recorded instant.
     */
    async listCancellationRetryPage(
        input: ListCancellationRetryPageInput
    ): Promise<ReadonlyArray<CancellationRetryRow>> {
        const db = input.tx ?? getDb();
        const decision = db
            .selectDistinctOn([domainEvent.entityId], {
                entityId: domainEvent.entityId,
                eventId: domainEvent.id,
                transition: domainEvent.reason,
                decidedAt: domainEvent.occurredAt,
                actorType: domainEvent.actorType
            })
            .from(domainEvent)
            .where(
                and(
                    eq(domainEvent.entityType, 'subscription'),
                    eq(domainEvent.eventType, CANCELLATION_DECIDED_EVENT)
                )
            )
            .orderBy(domainEvent.entityId, desc(domainEvent.occurredAt), desc(domainEvent.seq))
            .as('decision');
        const rows = await db
            .select({
                subscription: subscriptions,
                providerLink: providerLinks,
                eventId: decision.eventId,
                transition: decision.transition,
                decidedAt: decision.decidedAt,
                actorType: decision.actorType
            })
            .from(subscriptions)
            .innerJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
            .innerJoin(decision, eq(decision.entityId, sql`${subscriptions.id}::text`))
            .where(
                and(
                    input.includeScheduled
                        ? or(
                              inArray(subscriptions.status, TERMINAL_SUBSCRIPTION_STATUSES),
                              and(
                                  eq(subscriptions.status, 'CANCEL_SCHEDULED'),
                                  eq(decision.transition, 'S11')
                              )
                          )
                        : inArray(subscriptions.status, TERMINAL_SUBSCRIPTION_STATUSES),
                    input.decidedSince === undefined
                        ? undefined
                        : gte(decision.decidedAt, input.decidedSince),
                    input.afterSubscriptionId === undefined
                        ? undefined
                        : gt(subscriptions.id, input.afterSubscriptionId),
                    input.unconfirmedOnly
                        ? and(
                              sql`${providerLinks.cancelledSeenAt} IS NULL`,
                              sql`NOT EXISTS (SELECT 1 FROM reconciliation_mark rm WHERE rm.subscription_id = ${subscriptions.id} AND rm.reason = 'CANCELACION_SIN_CONFIRMAR' AND rm.lifted_at IS NULL)`
                          )
                        : undefined
                )
            )
            .orderBy(asc(subscriptions.id))
            .limit(input.limit);
        return rows.map((row) => ({
            subscription: row.subscription,
            providerLink: row.providerLink,
            decision: {
                eventId: row.eventId,
                transition: row.transition ?? '',
                decidedAt: row.decidedAt,
                actorType: row.actorType
            }
        }));
    }

    /** The most recent cancellation decision recorded for one subscription, or null. */
    async findCancellationDecision(
        input: FindCancellationDecisionInput
    ): Promise<CancellationDecision | null> {
        const db = input.tx ?? getDb();
        const [row] = await db
            .select({
                eventId: domainEvent.id,
                transition: domainEvent.reason,
                decidedAt: domainEvent.occurredAt,
                actorType: domainEvent.actorType
            })
            .from(domainEvent)
            .where(
                and(
                    eq(domainEvent.entityType, 'subscription'),
                    eq(domainEvent.entityId, input.subscriptionId),
                    eq(domainEvent.eventType, CANCELLATION_DECIDED_EVENT)
                )
            )
            .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.seq))
            .limit(1);
        if (!row) return null;
        return {
            eventId: row.eventId,
            transition: row.transition ?? '',
            decidedAt: row.decidedAt,
            actorType: row.actorType
        };
    }

    /** Finds a provider link by the unique provider and provider id pair, or null. */
    async findLinkByProviderId(
        input: FindLinkByProviderIdInput
    ): Promise<SelectProviderLink | null> {
        const db = input.tx ?? getDb();
        const [link] = await db
            .select()
            .from(providerLinks)
            .where(
                and(
                    eq(providerLinks.provider, input.provider),
                    eq(providerLinks.providerId, input.providerId)
                )
            )
            .limit(1);
        return link ?? null;
    }

    /** Locks only the subscription row, then reads its optional link in a separate query. */
    async lockSubscriptionForLink(
        input: LockSubscriptionForLinkInput
    ): Promise<LockedSubscriptionForLink | null> {
        const [subscription] = await input.tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, input.subscriptionId))
            .limit(1)
            .for('update');
        if (!subscription) return null;
        const [providerLink] = await input.tx
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, input.subscriptionId))
            .limit(1);
        return { subscription, providerLink: providerLink ?? null };
    }

    /** Inserts a provider link; the database's 23505 errors pass through to the service. */
    async insertProviderLink(
        input: InsertReconciliationProviderLinkInput
    ): Promise<SelectProviderLink> {
        const db = input.tx ?? getDb();
        const [providerLink] = await db
            .insert(providerLinks)
            .values({
                subscriptionId: input.subscriptionId,
                provider: input.provider,
                providerId: input.providerId
            })
            .returning();
        if (!providerLink) throw new Error('Provider link insert returned no row');
        return providerLink;
    }

    /** Inserts the identity-free receipt tombstone; its link must be inserted before transaction commit. */
    async insertReceiptTombstone(input: InsertReceiptTombstoneInput): Promise<SelectSubscription> {
        const [subscription] = await input.tx
            .insert(subscriptions)
            .values({ class: 'LAPIDA', status: 'CANCELLED' })
            .returning();
        if (!subscription) throw new Error('Receipt tombstone insert returned no row');
        return subscription;
    }
}

/** Shared reconciliation inventory persistence model. */
export const reconciliationInventoryModel = new ReconciliationInventoryModel();
