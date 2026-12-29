import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { billingOptions } from '../../schemas/vertical/billing-option.dbschema.ts';
import { creationSweepAttempts } from '../../schemas/vertical/creation-sweep-attempt.dbschema.ts';
import {
    idempotencyKeys,
    type SelectIdempotencyKey
} from '../../schemas/vertical/idempotency-key.dbschema.ts';
import { plans, planVersions } from '../../schemas/vertical/plan-catalog.dbschema.ts';
import {
    providerLinks,
    type SelectProviderLink
} from '../../schemas/vertical/provider-link.dbschema.ts';
import {
    type SelectSubscription,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { reconciliationInventoryModel } from '../reconciliation-inventory/reconciliation-inventory.model.ts';

/** Input for a bounded keyset page of pending card creations. */
export interface ListPendingCreationPageInput {
    readonly now: Date;
    readonly afterSubscriptionId?: string;
    readonly limit: number;
    readonly tx?: DrizzleClient;
}

/** One pending creation and the persistence context needed to call the provider. */
export interface PendingCreationRow {
    readonly subscription: SelectSubscription;
    readonly providerLink: SelectProviderLink | null;
    readonly newestCreateKey: SelectIdempotencyKey | null;
    readonly userEmail: string | null;
    readonly payerEmail: string | null;
    /** `null` for an agreement payer (`ACUERDO`), whose terms come from its version. */
    readonly planName: string | null;
    readonly planSlug: string | null;
}

/** Input for minting a persisted key before retrying an external creation. */
export interface MintCreateKeyIfUnlinkedInput {
    readonly subscriptionId: string;
    readonly createdAt: Date;
    /**
     * The newest `PREAPPROVAL_CREATE` key the caller decided on (`null` when it saw none). The
     * mint is refused when another writer added a newer key since (HOS-2726), so a decision
     * taken on a stale snapshot never resends a creation S1 already retried.
     */
    readonly expectedNewestKey: string | null;
    readonly tx?: DrizzleClient;
}

/** Input for completing the creation key a recovered authorization answers (HOS-1725). */
export interface CompleteNewestCreateKeyInput {
    readonly subscriptionId: string;
    /** Sanitized, application-owned result; never a raw provider response. */
    readonly result: Record<string, unknown>;
    readonly completedAt: Date;
    readonly tx: DrizzleClient;
}

/** Read model and narrow key writer used by the creation sweep. */
export class CreationSweepModel {
    /** Read persisted search cadence rows for a bounded group of subscriptions. */
    async listAttempts(input: {
        readonly subscriptionIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyArray<typeof creationSweepAttempts.$inferSelect>> {
        if (input.subscriptionIds.length === 0) return [];
        return (input.tx ?? getDb())
            .select()
            .from(creationSweepAttempts)
            .where(inArray(creationSweepAttempts.subscriptionId, [...input.subscriptionIds]));
    }

    /** Persist the next search time after a successful provider search. */
    async upsertAttempt(input: {
        readonly subscriptionId: string;
        readonly attempts: number;
        readonly nextSearchAt: Date;
        readonly resetMarker: string | null;
        readonly tx?: DrizzleClient;
    }): Promise<void> {
        const db = input.tx ?? getDb();
        await db
            .insert(creationSweepAttempts)
            .values({
                subscriptionId: input.subscriptionId,
                attempts: input.attempts,
                nextSearchAt: input.nextSearchAt,
                resetMarker: input.resetMarker
            })
            .onConflictDoUpdate({
                target: creationSweepAttempts.subscriptionId,
                set: {
                    attempts: input.attempts,
                    nextSearchAt: input.nextSearchAt,
                    resetMarker: input.resetMarker
                }
            });
    }

    /**
     * Lists pending CARD rows, PRINCIPAL or agreement payer, whose authorization window is still open.
     * Linked rows remain candidates because duplicate creations can arrive while
     * the local row is pending; ACTIVE rows belong to the portfolio sweep (B11.1),
     * which reads them by provider id.
     */
    async listPendingCreationPage(
        input: ListPendingCreationPageInput
    ): Promise<ReadonlyArray<PendingCreationRow>> {
        const db = input.tx ?? getDb();
        const newestKey = sql`${idempotencyKeys.key} = (
            SELECT newest.key FROM idempotency_key AS newest
            WHERE newest.subject_id = ${subscriptions.id}
              AND newest.operation = 'PREAPPROVAL_CREATE'
            ORDER BY newest.created_at DESC, newest.key DESC
            LIMIT 1
        )`;
        return db
            .select({
                subscription: subscriptions,
                providerLink: providerLinks,
                newestCreateKey: idempotencyKeys,
                userEmail: users.email,
                payerEmail: sql<
                    string | null
                >`coalesce(${subscriptions.declaredPayerEmail}, ${users.email})`,
                planName: plans.name,
                planSlug: plans.slug
            })
            .from(subscriptions)
            .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
            .leftJoin(
                idempotencyKeys,
                and(
                    eq(idempotencyKeys.subjectId, subscriptions.id),
                    eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE'),
                    newestKey
                )
            )
            .leftJoin(users, eq(users.id, subscriptions.userId))
            .leftJoin(billingOptions, eq(billingOptions.id, subscriptions.billingOptionId))
            .leftJoin(planVersions, eq(planVersions.id, billingOptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .where(
                and(
                    inArray(subscriptions.class, ['PRINCIPAL', 'ACUERDO']),
                    eq(subscriptions.status, 'PENDING_AUTHORIZATION'),
                    eq(subscriptions.paymentMethod, 'CARD'),
                    or(
                        isNull(subscriptions.authorizationWindowEndsAt),
                        gt(subscriptions.authorizationWindowEndsAt, input.now)
                    ),
                    input.afterSubscriptionId === undefined
                        ? undefined
                        : gt(subscriptions.id, input.afterSubscriptionId)
                )
            )
            .orderBy(asc(subscriptions.id))
            .limit(input.limit);
    }

    /**
     * Locks a pending creation and rechecks what the caller decided on: the row is still
     * `PENDING_AUTHORIZATION`, still has no provider link and its newest creation key is still
     * `expectedNewestKey`. The lock is held until the caller's transaction ends.
     *
     * @returns `false` when another writer changed any of the three since the caller read them
     */
    async lockUnlinkedCreation(input: {
        readonly subscriptionId: string;
        readonly expectedNewestKey: string | null;
        readonly tx: DrizzleClient;
    }): Promise<boolean> {
        const { subscriptionId, tx } = input;
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            subscriptionId,
            tx
        });
        if (
            locked?.subscription.status !== 'PENDING_AUTHORIZATION' ||
            locked.providerLink !== null
        ) {
            return false;
        }
        // HOS-2726: same ordering as `findLiveCommitment` and the sweep's page read.
        const [newest] = await tx
            .select({ key: idempotencyKeys.key })
            .from(idempotencyKeys)
            .where(
                and(
                    eq(idempotencyKeys.subjectId, subscriptionId),
                    eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
                )
            )
            .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key))
            .limit(1);
        return (newest?.key ?? null) === input.expectedNewestKey;
    }

    /**
     * Locks and rechecks a pending unlinked row whose newest creation key is still
     * `expectedNewestKey`, then persists a fresh creation key.
     * The caller's transaction is reused or a local one commits before the provider call.
     *
     * @returns The minted key, or `null` when the row is no longer pending and unlinked or its
     *   newest key changed since the caller read it
     */
    async mintCreateKeyIfUnlinked(
        input: MintCreateKeyIfUnlinkedInput
    ): Promise<{ readonly key: string } | null> {
        const write = async (tx: DrizzleClient): Promise<{ readonly key: string } | null> => {
            if (!(await this.lockUnlinkedCreation({ ...input, tx }))) return null;
            const key = randomUUID();
            await tx.insert(idempotencyKeys).values({
                key,
                operation: 'PREAPPROVAL_CREATE',
                subjectId: input.subscriptionId,
                createdAt: input.createdAt
            });
            return { key };
        };
        return input.tx ? write(input.tx) : getDb().transaction(write);
    }

    /**
     * Completes the subscription's NEWEST `PREAPPROVAL_CREATE` key with `result`, only while it
     * is still incomplete (HOS-1725).
     *
     * "Newest" is the order `SubscriptionModel.findLiveCommitment` reads (`created_at DESC, key
     * DESC`), so the key completed here is exactly the one S1's reuse decides on. Older keys of
     * dead attempts are left as they are: nothing reads them. A key that is already completed
     * (an `applied: false` creation, or a concurrent writer) is never overwritten.
     *
     * Run it inside the caller's transaction, after locking the subscription, so the key and the
     * provider link it describes commit together.
     *
     * @param input.subscriptionId - The subject of the key
     * @param input.result - The sanitized, application-owned result to store
     * @param input.completedAt - The caller's decision instant
     * @param input.tx - The caller's transaction
     * @returns `true` when a key was completed
     */
    async completeNewestCreateKey(input: CompleteNewestCreateKeyInput): Promise<boolean> {
        const [newest] = await input.tx
            .select({ key: idempotencyKeys.key, completedAt: idempotencyKeys.completedAt })
            .from(idempotencyKeys)
            .where(
                and(
                    eq(idempotencyKeys.subjectId, input.subscriptionId),
                    eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
                )
            )
            .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key))
            .limit(1)
            .for('update');
        if (!newest || newest.completedAt !== null) return false;
        const completed = await input.tx
            .update(idempotencyKeys)
            .set({ result: input.result, completedAt: input.completedAt })
            .where(and(eq(idempotencyKeys.key, newest.key), isNull(idempotencyKeys.completedAt)))
            .returning({ key: idempotencyKeys.key });
        return completed.length === 1;
    }
}

/** Shared creation sweep persistence model. */
export const creationSweepModel = new CreationSweepModel();
