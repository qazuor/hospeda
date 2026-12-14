/**
 * HOS-3026 against PostgreSQL: an internal test account (`users.is_internal_account`)
 * publishes nothing to the outbound integrations.
 *
 * - Capture (extras 061, `integration_capture_owner_is_internal`): no fact is written
 *   for any row owned by a marked account, one case per captured entity type: the
 *   user itself, accommodations, venues, experiences, partners, trial, subscription,
 *   covered_period, refund, reconciliation_mark and reconciliation_mark_payment. Each
 *   owner branch of the plpgsql resolver runs: a refund over a manual payment, a mark
 *   and a payment that hang from an addon instance (`addon_instance.owner_id`).
 * - The same writes for an UNMARKED account are captured exactly as before (the
 *   control half of every case), and catalog rows (no owner) are always captured.
 * - Marking an account that already published events writes no new fact, and nor
 *   does a later change of that account (not even the closure's lifecycle change).
 * - The historical backfill skips every row an internal account owns, and still
 *   backfills an unmarked account.
 *
 * Every case runs in a rolled-back transaction.
 */
import { type DrizzleClient, sql } from '@repo/db';
import type { IntegrationCapturedTableName } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { countIntegrationBackfillSourceRows } from '../../../src/services/integration/backfill-integration-sources';
import {
    closeServiceTestPool,
    seedAccommodation,
    seedExperience,
    seedVenue,
    withServiceTestTransaction
} from './helpers';
import {
    backfill,
    insertPairs,
    insertS38Event,
    insertSubscription,
    storedEventsOf
} from './integration-backfill.kit';
import { factsOf, insertPlan, insertUser } from './integration-translators.kit';

afterAll(closeServiceTestPool);

/** Marks (or unmarks) an account as internal, as the admin route does. */
async function markInternal(tx: DrizzleClient, userId: string, internal = true): Promise<void> {
    await tx.execute(
        sql`UPDATE users SET is_internal_account = ${internal},
            internal_account_marked_at = now() WHERE id = ${userId}`
    );
}

/** Number of facts captured for one row of one table. */
async function factCount(
    tx: DrizzleClient,
    table: IntegrationCapturedTableName,
    rowId: string
): Promise<number> {
    return (await factsOf({ tx, table, rowId })).length;
}

/** First column `id` of a raw `RETURNING id`. */
async function returningId(tx: DrizzleClient, query: ReturnType<typeof sql>): Promise<string> {
    const result = await tx.execute<{ id: string }>(query);
    return String(result.rows[0]?.id);
}

/** An internal user, a normal user, and a plan, ready for billing rows. */
async function twoOwners(tx: DrizzleClient) {
    const internalId = await insertUser(tx, 'hos3026-internal');
    const normalId = await insertUser(tx, 'hos3026-normal');
    await markInternal(tx, internalId);
    const plan = await insertPlan(tx);
    return { internalId, normalId, plan };
}

/** Inserts a succeeded card payment of `subscriptionId`; returns its id. */
async function insertPayment(tx: DrizzleClient, subscriptionId: string): Promise<string> {
    return returningId(
        tx,
        sql`INSERT INTO payment (subscription_id, amount, currency, status, provider, provider_fact_id, fact_at, refunded_amount)
            VALUES (${subscriptionId}, 1000, 'ARS', 'SUCCEEDED', 'TEST', ${crypto.randomUUID()}, now(), 0)
            RETURNING id`
    );
}

/** The billing chain of one owner: subscription, payment and every captured row on it. */
async function billingChain(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly plan: { readonly planVersionId: string; readonly billingOptionId: string };
}) {
    const { tx, userId, plan } = input;
    const subscriptionId = await insertSubscription({
        tx,
        userId,
        pair: plan,
        status: 'ACTIVE'
    });
    const paymentId = await insertPayment(tx, subscriptionId);
    const coveredPeriodId = await returningId(
        tx,
        sql`INSERT INTO covered_period (subscription_id, period_start, payment_id, credited_at)
            VALUES (${subscriptionId}, now(), ${paymentId}, now()) RETURNING id`
    );
    const refundId = await returningId(
        tx,
        sql`INSERT INTO refund (payment_id, amount, reason, status, executed_via, executed_at)
            VALUES (${paymentId}, 25, 'CUSTOMER_REQUEST', 'EXECUTED', 'PROVIDER', now())
            RETURNING id`
    );
    const markId = await returningId(
        tx,
        sql`INSERT INTO reconciliation_mark (subscription_id, reason)
            VALUES (${subscriptionId}, 'CONTRACARGO') RETURNING id`
    );
    const markPaymentId = await returningId(
        tx,
        sql`INSERT INTO reconciliation_mark_payment (mark_id, payment_id)
            VALUES (${markId}, ${paymentId}) RETURNING id`
    );
    return { subscriptionId, paymentId, coveredPeriodId, refundId, markId, markPaymentId };
}

/** An active addon instance owned by `ownerId`; returns its id. */
async function insertAddonInstance(tx: DrizzleClient, ownerId: string): Promise<string> {
    const addonId = await returningId(
        tx,
        sql`INSERT INTO addon (slug, name) VALUES (${`hos3026-${crypto.randomUUID()}`}, 'HOS-3026 addon')
            RETURNING id`
    );
    const versionId = await returningId(
        tx,
        sql`INSERT INTO addon_version (addon_id, validity, validity_days, scope_type)
            VALUES (${addonId}, 'FIXED_DAYS', 30, 'USER') RETURNING id`
    );
    const productId = await returningId(
        tx,
        sql`INSERT INTO addon_product (version_id, addon_id, price, currency, charge_kind, compatible_verticals)
            VALUES (${versionId}, ${addonId}, 100, 'ARS', 'UNA_VEZ', ARRAY['accommodation']) RETURNING id`
    );
    return returningId(
        tx,
        sql`INSERT INTO addon_instance (product_id, addon_version_id, owner_id, status)
            VALUES (${productId}, ${versionId}, ${ownerId}, 'ACTIVE') RETURNING id`
    );
}

/**
 * The rows whose owner resolves through the less common branches: a refund over a
 * manual payment (manual payment -> subscription -> user), and a payment, its refund,
 * a mark and its mark payment that hang from an addon instance (-> owner_id).
 */
async function indirectOwnerChain(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly plan: { readonly planVersionId: string; readonly billingOptionId: string };
}) {
    const { tx, userId, plan } = input;
    const subscriptionId = await insertSubscription({ tx, userId, pair: plan, status: 'ACTIVE' });
    const manualPaymentId = await returningId(
        tx,
        sql`INSERT INTO manual_payment (subscription_id, period_start, status)
            VALUES (${subscriptionId}, now(), 'AWAITING') RETURNING id`
    );
    const manualRefundId = await returningId(
        tx,
        sql`INSERT INTO refund (manual_payment_id, amount, reason, status, executed_via, executed_at)
            VALUES (${manualPaymentId}, 25, 'CUSTOMER_REQUEST', 'EXECUTED', 'EXTERNAL', now())
            RETURNING id`
    );
    const instanceId = await insertAddonInstance(tx, userId);
    const addonPaymentId = await returningId(
        tx,
        sql`INSERT INTO payment (addon_instance_id, amount, currency, status, provider, provider_fact_id, fact_at, refunded_amount)
            VALUES (${instanceId}, 1000, 'ARS', 'SUCCEEDED', 'TEST', ${crypto.randomUUID()}, now(), 0)
            RETURNING id`
    );
    const addonRefundId = await returningId(
        tx,
        sql`INSERT INTO refund (payment_id, amount, reason, status, executed_via, executed_at)
            VALUES (${addonPaymentId}, 25, 'CUSTOMER_REQUEST', 'EXECUTED', 'PROVIDER', now())
            RETURNING id`
    );
    const addonMarkId = await returningId(
        tx,
        sql`INSERT INTO reconciliation_mark (addon_instance_id, reason)
            VALUES (${instanceId}, 'CONTRACARGO') RETURNING id`
    );
    const addonMarkPaymentId = await returningId(
        tx,
        sql`INSERT INTO reconciliation_mark_payment (mark_id, payment_id)
            VALUES (${addonMarkId}, ${addonPaymentId}) RETURNING id`
    );
    return { manualRefundId, addonRefundId, addonMarkId, addonMarkPaymentId };
}

/** Clones a listing row under a fresh id and slug (an INSERT by the same owner). */
async function cloneListing(
    tx: DrizzleClient,
    table: 'accommodations' | 'venues' | 'experiences',
    id: string
): Promise<string> {
    const cloneId = crypto.randomUUID();
    await tx.execute(
        sql.raw(`INSERT INTO ${table}
            SELECT (jsonb_populate_record(NULL::${table}, to_jsonb(t) || jsonb_build_object(
                'id', '${cloneId}', 'slug', t.slug || '-hos3026'))).*
            FROM ${table} t WHERE t.id = '${id}'`)
    );
    return cloneId;
}

describe('HOS-3026 capture: users', () => {
    it('captures nothing of an account created already marked, and captures a normal one', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const internalId = crypto.randomUUID();
            const normalId = crypto.randomUUID();

            // Act
            for (const [id, internal] of [
                [internalId, true],
                [normalId, false]
            ] as const) {
                await tx.execute(
                    sql`INSERT INTO users (id, slug, email, display_name, email_verified, lifecycle_state, is_internal_account)
                        VALUES (${id}, ${`hos3026-${id}`}, ${`hos3026-${id}@example.com`}, 'Ana', true, 'ACTIVE', ${internal})`
                );
                await tx.execute(sql`UPDATE users SET display_name = 'Ana Gómez' WHERE id = ${id}`);
            }

            // Assert
            expect(await factCount(tx, 'users', internalId)).toBe(0);
            const normal = await factsOf({ tx, table: 'users', rowId: normalId });
            expect(normal.map((fact) => fact.op)).toEqual(['INSERT', 'UPDATE']);
        });
    });

    it('marking an account that already published writes no fact, nor does any later change', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: the account already has its creation fact.
            const userId = await insertUser(tx, 'hos3026-late');
            expect(await factCount(tx, 'users', userId)).toBe(1);

            // Act: mark it, then change watched columns, including a closure.
            await markInternal(tx, userId);
            await tx.execute(
                sql`UPDATE users SET email = ${`closed-${userId}@example.com`}, display_name = 'Cerrada',
                    lifecycle_state = 'ARCHIVED', deleted_at = now() WHERE id = ${userId}`
            );

            // Assert: still only the creation fact (no account.closed source).
            expect(await factCount(tx, 'users', userId)).toBe(1);
        });
    });

    it('unmarking restores capture for the account', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const userId = await insertUser(tx, 'hos3026-unmark');
            await markInternal(tx, userId);

            // Act
            await markInternal(tx, userId, false);
            await tx.execute(sql`UPDATE users SET display_name = 'Ana B' WHERE id = ${userId}`);

            // Assert
            const facts = await factsOf({ tx, table: 'users', rowId: userId });
            expect(facts.map((fact) => fact.op)).toEqual(['INSERT', 'UPDATE']);
        });
    });
});

describe('HOS-3026 capture: listings', () => {
    const seeds = {
        accommodations: async (tx: DrizzleClient) => {
            const seeded = await seedAccommodation(tx);
            return { ownerId: seeded.userId, listingId: seeded.accommodationId };
        },
        venues: async (tx: DrizzleClient) => {
            const seeded = await seedVenue(tx);
            return { ownerId: seeded.ownerId, listingId: seeded.venueId };
        },
        experiences: async (tx: DrizzleClient) => {
            const seeded = await seedExperience(tx);
            return { ownerId: seeded.ownerId, listingId: seeded.experienceId };
        }
    } as const;

    for (const table of ['accommodations', 'venues', 'experiences'] as const) {
        it(`${table}: no INSERT or UPDATE fact for an internal owner; a normal owner still captures`, async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange
                const internal = await seeds[table](tx);
                const normal = await seeds[table](tx);
                await markInternal(tx, internal.ownerId);
                const internalBefore = await factCount(tx, table, internal.listingId);
                const normalBefore = await factCount(tx, table, normal.listingId);

                // Act
                for (const { listingId } of [internal, normal]) {
                    await tx.execute(
                        sql.raw(
                            `UPDATE ${table} SET name = name || ' (editado)' WHERE id = '${listingId}'`
                        )
                    );
                }
                const internalClone = await cloneListing(tx, table, internal.listingId);
                const normalClone = await cloneListing(tx, table, normal.listingId);

                // Assert
                expect(await factCount(tx, table, internal.listingId)).toBe(internalBefore);
                expect(await factCount(tx, table, internalClone)).toBe(0);
                expect(await factCount(tx, table, normal.listingId)).toBe(normalBefore + 1);
                expect(await factCount(tx, table, normalClone)).toBe(1);
            });
        });
    }

    it('partners: no fact for an internal owner; a normal owner still captures', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const { internalId, normalId } = await twoOwners(tx);
            const internalPartner = crypto.randomUUID();
            const normalPartner = crypto.randomUUID();

            // Act
            for (const [id, owner] of [
                [internalPartner, internalId],
                [normalPartner, normalId]
            ] as const) {
                await tx.execute(
                    sql`INSERT INTO partners (id, slug, name, type, owner_user_id)
                        VALUES (${id}, ${`hos3026-${id}`}, 'Partner HOS-3026', 'business', ${owner})`
                );
            }

            // Assert
            expect(await factCount(tx, 'partners', internalPartner)).toBe(0);
            expect(await factCount(tx, 'partners', normalPartner)).toBe(1);
        });
    });
});

describe('HOS-3026 capture: trial and billing', () => {
    it('trial: no fact for an internal account; a normal account still captures', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const { internalId, normalId } = await twoOwners(tx);

            // Act
            const ids: Record<string, string> = {};
            for (const userId of [internalId, normalId]) {
                ids[userId] = await returningId(
                    tx,
                    sql`INSERT INTO trial (user_id, vertical, status, email_pseudonym)
                        VALUES (${userId}, 'accommodation', 'TRIAL_CONVERTED', ${'a'.repeat(32) + crypto.randomUUID().replaceAll('-', '')})
                        RETURNING id`
                );
            }

            // Assert
            expect(await factCount(tx, 'trial', ids[internalId] ?? '')).toBe(0);
            expect(await factCount(tx, 'trial', ids[normalId] ?? '')).toBe(1);
        });
    });

    it('subscription, covered_period, refund, reconciliation_mark, reconciliation_mark_payment', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const { internalId, normalId, plan } = await twoOwners(tx);

            // Act
            const internal = await billingChain({ tx, userId: internalId, plan });
            const normal = await billingChain({ tx, userId: normalId, plan });
            await tx.execute(
                sql`UPDATE subscription SET status = 'CANCELLED'
                    WHERE id IN (${internal.subscriptionId}, ${normal.subscriptionId})`
            );

            // Assert: one row per captured table, each side.
            const rows = [
                ['subscription', 'subscriptionId', 2],
                ['covered_period', 'coveredPeriodId', 1],
                ['refund', 'refundId', 1],
                ['reconciliation_mark', 'markId', 1],
                ['reconciliation_mark_payment', 'markPaymentId', 1]
            ] as const;
            for (const [table, key, expected] of rows) {
                expect(await factCount(tx, table, internal[key]), `${table} internal`).toBe(0);
                expect(await factCount(tx, table, normal[key]), `${table} normal`).toBe(expected);
            }
        });
    });

    it('owner through a manual payment or an addon instance: skipped when internal, captured when normal', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const { internalId, normalId, plan } = await twoOwners(tx);

            // Act
            const internal = await indirectOwnerChain({ tx, userId: internalId, plan });
            const normal = await indirectOwnerChain({ tx, userId: normalId, plan });

            // Assert: each row resolves its owner through a different branch.
            const rows = [
                ['refund', 'manualRefundId'],
                ['refund', 'addonRefundId'],
                ['reconciliation_mark', 'addonMarkId'],
                ['reconciliation_mark_payment', 'addonMarkPaymentId']
            ] as const;
            for (const [table, key] of rows) {
                expect(await factCount(tx, table, internal[key]), `${key} internal`).toBe(0);
                expect(await factCount(tx, table, normal[key]), `${key} normal`).toBe(1);
            }
        });
    });

    it('catalog rows have no owner and are always captured', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Act
            const plan = await insertPlan(tx);

            // Assert
            expect(await factCount(tx, 'billing_option', plan.billingOptionId)).toBe(1);
            expect(await factCount(tx, 'plan_version', plan.planVersionId)).toBe(1);
        });
    });
});

describe('HOS-3026 backfill', () => {
    it('skips every row of an internal account and backfills a normal one', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: same shape on both sides; the internal account is marked AFTER
            // its rows exist (the production case: accounts marked post hoc).
            const internalId = await insertUser(tx, 'hos3026-bf-internal');
            const normalId = await insertUser(tx, 'hos3026-bf-normal');
            const { a, b } = await insertPairs(tx);
            const internalSub = await insertSubscription({
                tx,
                userId: internalId,
                pair: a,
                status: 'ACTIVE'
            });
            const normalSub = await insertSubscription({
                tx,
                userId: normalId,
                pair: a,
                status: 'ACTIVE'
            });
            const effectiveAt = new Date('2026-05-01T12:00:00.000Z');
            for (const subscriptionId of [internalSub, normalSub]) {
                await insertS38Event({ tx, subscriptionId, from: a, to: b, effectiveAt });
            }
            const internalAcc = await seedAccommodation(tx);
            const normalAcc = await seedAccommodation(tx);
            for (const userId of [internalId, internalAcc.userId]) {
                await markInternal(tx, userId);
            }
            const internalRestrict = {
                users: [internalId, internalAcc.userId],
                subscription: [internalSub],
                accommodations: [internalAcc.accommodationId]
            };
            const normalRestrict = {
                users: [normalId, normalAcc.userId],
                subscription: [normalSub],
                accommodations: [normalAcc.accommodationId]
            };

            // Act
            const internalCount = await countIntegrationBackfillSourceRows({
                tx,
                restrictTo: internalRestrict
            });
            const internalRun = await backfill({ tx, restrictTo: internalRestrict });
            const normalCount = await countIntegrationBackfillSourceRows({
                tx,
                restrictTo: normalRestrict
            });
            const normalRun = await backfill({ tx, restrictTo: normalRestrict });

            // Assert
            expect(internalCount).toBe(0);
            expect(internalRun.failures).toEqual([]);
            expect(internalRun.inserted).toBe(0);
            expect(
                await storedEventsOf({
                    tx,
                    ids: [internalId, internalAcc.userId, internalSub, internalAcc.accommodationId]
                })
            ).toEqual([]);
            // users x2, subscription INSERT, the S38 change, the accommodation.
            expect(normalCount).toBe(5);
            expect(normalRun.failures).toEqual([]);
            const normalEvents = await storedEventsOf({
                tx,
                ids: [normalId, normalAcc.userId, normalSub, normalAcc.accommodationId]
            });
            expect(normalEvents.map((event) => event.type).sort()).toEqual(
                [
                    'listing.created',
                    'subscription.created',
                    'subscription.plan_changed',
                    'user.created',
                    'user.created'
                ].sort()
            );
        });
    });
});
