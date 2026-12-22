/**
 * HOS-3206 (billing core): the packs of an owner whose trial lapsed without a plan, over
 * COMMITTED rows, because `cancelPacksOnTrialLapse` opens its own transaction and savepoints.
 *
 * Covers: the cancellation through the existing A5 flow (no refund, reconciliation mark
 * `COMPLEMENTO_CON_PERIODO_COBRADO_POR_OTRA_CAUSA` proposing `NO_REFUND`), exactly one localized mail
 * and no generic notice (S3), a replay that is idempotent, and every reason to KEEP a pack: a plan
 * in another compatible vertical, a live grant, a checkout in progress (S1), a running trial in
 * another compatible vertical and a courtesy pause (S2). A LISTING pack on a deleted listing is
 * skipped without aborting the rest, and the retry pass finds what a missed callback left.
 *
 * The live-grant case injects the anchor reader: the real reader has its own integration tests
 * (`addon-orphanhood-live-anchor.test.ts`).
 */
import {
    addonInstances,
    type DrizzleClient,
    emailOutbox,
    eq,
    payments,
    providerLinks,
    RECONCILIATION_MARK_REASON_CATALOG,
    reconciliationMarks,
    refunds,
    sql,
    subscriptionPauses,
    subscriptions,
    trials
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
    type CancelPacksOnTrialLapsePorts,
    cancelPacksOnTrialLapse,
    findLapsedTrialsWithLivePacks
} from '../../../src/services/billing/addon/cancel-packs-on-trial-lapse.service';
import { readTrialLapseNoticeForComplement } from '../../../src/services/billing/addon/trial-lapsed-packs-notice';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    seedComplement,
    seedComplementCharge,
    seedOrphanInstance,
    seedOrphanOwner,
    seedPrincipal
} from './support/addon-orphan-fixtures';
import { trialFixture } from './support/addon-purchase-fixtures';
import { addonPolicyFromTx } from './support/coverage-fixtures';

afterAll(closeServiceTestPool);

const NOW = new Date('2026-12-22T12:00:00.000Z');
const LAPSED = 'venue';
const TRIAL_MAIL = 'billing.trial-lapsed-packs-cancelled';
const GENERIC_MAIL = 'billing.addon-cancelled';
const POISON = 'partner';

interface Harness {
    readonly ports: CancelPacksOnTrialLapsePorts;
    readonly fake: FakePaymentProvider;
    readonly setListing: (id: string, vertical: string, ownerId: string) => void;
    readonly anchor: (userId: string, vertical: string) => void;
}

/** Ports over the test DB; the notice double never enqueues and reads the replacement mail. */
function harness(): Harness {
    const db = getServiceTestDb();
    const fake = new FakePaymentProvider({
        idNamespace: crypto.randomUUID(),
        clock: { now: () => NOW },
        honestAbout: [{ lie: 'M1', why: 'the complement needs an applied preapproval' }]
    });
    const listings = new Map<string, { vertical: string; ownerId: string }>();
    const anchors = new Set<string>();
    return {
        fake,
        setListing: (id, vertical, ownerId) => listings.set(id, { vertical, ownerId }),
        anchor: (userId, vertical) => anchors.add(`${userId}|${vertical}`),
        ports: {
            orphanhood: {
                addonPolicy: addonPolicyFromTx(db),
                listing: async ({ listingId }) => {
                    const found = listings.get(listingId);
                    if (found) return found as never;
                    const error = new Error('Listing missing');
                    error.name = 'ListingNotFoundError';
                    throw error;
                },
                liveAnchors: {
                    async hasLiveAnchor({ userId, vertical, tx }) {
                        // A real statement error on the act's own client: it aborts the
                        // transaction state unless a savepoint contains it.
                        if (vertical === POISON) await tx.execute(sql`select 1 / 0`);
                        return anchors.has(`${userId}|${vertical}`);
                    }
                }
            },
            coverageNotices: { emitCoverageChanged: async () => {} },
            provider: fake,
            clock: { now: () => NOW },
            // The API adapter's behaviour for this cause (S3): never enqueue the generic notice, and
            // answer the delivery state of the trial-lapse mail. The mail is marked delivered first,
            // as the outbox sender would have by the time the sweep retries the call.
            beforeCancelNotice: {
                beforeCancel: async ({ subscriptionId }) => {
                    await db
                        .update(emailOutbox)
                        .set({ status: 'sent' })
                        .where(eq(emailOutbox.template, TRIAL_MAIL));
                    const replaced = await readTrialLapseNoticeForComplement({
                        complementSubscriptionId: subscriptionId
                    });
                    return replaced?.status ?? 'NO_RECIPIENT';
                }
            }
        }
    };
}

async function newOwner(): Promise<string> {
    const { userId } = await getServiceTestDb().transaction(async (raw) =>
        seedOrphanOwner(raw as unknown as DrizzleClient)
    );
    return userId;
}

/** A USER-scoped recurring pack with a real, approved preapproval and a charged, open period. */
async function recurringPack(input: {
    readonly h: Harness;
    readonly userId: string;
    readonly compatibleVerticals?: readonly string[];
}) {
    const { authorizationId } = await input.h.fake.authorize({
        reference: `lapse-${crypto.randomUUID()}`,
        amount: { amountMinor: 500000, currency: 'ARS' },
        cadence: { everyMonths: 1 },
        reason: 'trial lapse pack',
        returnUrl: 'https://example.test/return',
        payerEmail: `payer-${crypto.randomUUID()}@example.test`
    });
    await input.h.fake.approve({ authorizationId });
    return getServiceTestDb().transaction(async (raw) => {
        const tx = raw as unknown as DrizzleClient;
        const complement = await seedComplement(tx, {
            userId: input.userId,
            vertical: LAPSED,
            status: 'ACTIVE',
            withLink: false
        });
        await tx.insert(providerLinks).values({
            subscriptionId: complement.subscriptionId,
            provider: 'MERCADO_PAGO',
            providerId: authorizationId
        });
        const instance = await seedOrphanInstance(tx, {
            ownerId: input.userId,
            scopeType: 'USER',
            compatibleVerticals: input.compatibleVerticals ?? [LAPSED],
            status: 'ACTIVE',
            complementSubscriptionId: complement.subscriptionId
        });
        const factAt = new Date(NOW.getTime() - 3 * 86_400_000);
        const charge = await seedComplementCharge(tx, {
            subscriptionId: complement.subscriptionId,
            factAt,
            coveredPeriodStart: factAt
        });
        return {
            instanceId: instance.instanceId,
            complementId: complement.subscriptionId,
            authorizationId,
            paymentId: charge.paymentId
        };
    });
}

async function oneTimePack(input: {
    readonly userId: string;
    readonly scopeType?: 'USER' | 'LISTING';
    readonly targetId?: string;
}) {
    return getServiceTestDb().transaction(async (raw) =>
        seedOrphanInstance(raw as unknown as DrizzleClient, {
            ownerId: input.userId,
            scopeType: input.scopeType ?? 'USER',
            compatibleVerticals: [LAPSED],
            status: 'ACTIVE',
            chargeKind: 'UNA_VEZ',
            targetId: input.targetId ?? null
        })
    );
}

const statusOf = async (instanceId: string) =>
    (
        await getServiceTestDb()
            .select({ status: addonInstances.status })
            .from(addonInstances)
            .where(eq(addonInstances.id, instanceId))
    )[0]?.status;

const mailsOf = async (userId: string, template: string) =>
    (
        await getServiceTestDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, userId))
    ).filter((row) => row.template === template);

describe('HOS-3206 packs of a trial that lapsed without a plan', () => {
    it('cancels a recurring pack by A5, never refunds, opens the NO_REFUND mark and sends exactly one mail', async () => {
        const h = harness();
        const userId = await newOwner();
        const pack = await recurringPack({ h, userId });
        const cancel = vi.spyOn(h.fake, 'cancel');

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(result).toMatchObject({ cancelled: 1, kept: 0, failed: 0 });
        expect(await statusOf(pack.instanceId)).toBe('CANCELLED');
        const [complement] = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, pack.complementId));
        expect(complement?.status).toBe('CANCELLED');
        // No refund is requested: S21 ran with OTHER_CAUSE, which only opens a staff mark.
        expect(
            await getServiceTestDb()
                .select()
                .from(refunds)
                .where(eq(refunds.paymentId, pack.paymentId))
        ).toEqual([]);
        const marks = await getServiceTestDb()
            .select({ reason: reconciliationMarks.reason })
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, pack.complementId));
        expect(marks.map((mark) => mark.reason)).toEqual([
            'COMPLEMENTO_CON_PERIODO_COBRADO_POR_OTRA_CAUSA'
        ]);
        expect(
            RECONCILIATION_MARK_REASON_CATALOG.COMPLEMENTO_CON_PERIODO_COBRADO_POR_OTRA_CAUSA
                .defaultProposal
        ).toBe('NO_REFUND');
        expect(
            await getServiceTestDb().select().from(payments).where(eq(payments.id, pack.paymentId))
        ).toHaveLength(1);
        // S3: one localized mail, no generic notice, and the provider call still happens.
        expect(await mailsOf(userId, TRIAL_MAIL)).toHaveLength(1);
        expect(await mailsOf(userId, GENERIC_MAIL)).toHaveLength(0);
        const calls = cancel.mock.calls.filter(
            ([call]) => call.authorizationId === pack.authorizationId
        );
        expect(calls).toHaveLength(1);
    });

    it('is idempotent: a replay of the cron finds nothing live, cancels nothing and sends no second mail', async () => {
        const h = harness();
        const userId = await newOwner();
        await recurringPack({ h, userId });
        await oneTimePack({ userId });

        const first = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);
        const second = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(first.cancelled).toBe(2);
        expect(second).toMatchObject({ cancelled: 0, kept: 0 });
        const mails = await mailsOf(userId, TRIAL_MAIL);
        expect(mails).toHaveLength(1);
        expect((mails[0]?.payload as { packs: unknown[] }).packs).toHaveLength(2);
    });

    it('keeps a pack while a plan holds another vertical it covers (S2)', async () => {
        const h = harness();
        const userId = await newOwner();
        await getServiceTestDb().transaction(async (raw) =>
            seedPrincipal(raw as unknown as DrizzleClient, {
                userId,
                vertical: 'accommodation',
                status: 'ACTIVE'
            })
        );
        const both = await getServiceTestDb().transaction(async (raw) =>
            seedOrphanInstance(raw as unknown as DrizzleClient, {
                ownerId: userId,
                scopeType: 'USER',
                compatibleVerticals: [LAPSED, 'accommodation'],
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ'
            })
        );
        const only = await oneTimePack({ userId });

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(await statusOf(both.instanceId)).toBe('ACTIVE');
        expect(await statusOf(only.instanceId)).toBe('CANCELLED');
        expect(result).toMatchObject({ kept: 1, cancelled: 1 });
    });

    it('keeps a pack under a live permanent grant', async () => {
        const h = harness();
        const userId = await newOwner();
        const pack = await oneTimePack({ userId });
        h.anchor(userId, LAPSED);

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(result).toMatchObject({ cancelled: 0, kept: 1 });
        expect(await statusOf(pack.instanceId)).toBe('ACTIVE');
        expect(await mailsOf(userId, TRIAL_MAIL)).toHaveLength(0);
    });

    it('S1: keeps the pack while a checkout is in progress, and the retry cancels it once that dies', async () => {
        const h = harness();
        const userId = await newOwner();
        const pack = await oneTimePack({ userId });
        const principal = await getServiceTestDb().transaction(async (raw) =>
            seedPrincipal(raw as unknown as DrizzleClient, {
                userId,
                vertical: LAPSED,
                status: 'PENDING_AUTHORIZATION'
            })
        );

        const first = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);
        expect(first).toMatchObject({ cancelled: 0, kept: 1 });
        expect(await statusOf(pack.instanceId)).toBe('ACTIVE');

        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, principal.subscriptionId));
        const retry = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);
        expect(retry.cancelled).toBe(1);
        expect(await statusOf(pack.instanceId)).toBe('CANCELLED');
    });

    it('S2: keeps a pack while a trial is running in another vertical it covers', async () => {
        const h = harness();
        const userId = await newOwner();
        await trialFixture({ ownerId: userId, vertical: 'experience' });
        const pack = await getServiceTestDb().transaction(async (raw) =>
            seedOrphanInstance(raw as unknown as DrizzleClient, {
                ownerId: userId,
                scopeType: 'USER',
                compatibleVerticals: [LAPSED, 'experience'],
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ'
            })
        );

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(result).toMatchObject({ cancelled: 0, kept: 1 });
        expect(await statusOf(pack.instanceId)).toBe('ACTIVE');
    });

    it('S2: a live courtesy pause covers the pack', async () => {
        const h = harness();
        const userId = await newOwner();
        const pack = await oneTimePack({ userId });
        await getServiceTestDb().transaction(async (raw) => {
            const tx = raw as unknown as DrizzleClient;
            const { subscriptionId } = await seedPrincipal(tx, {
                userId,
                vertical: LAPSED,
                status: 'PAUSED'
            });
            await tx.insert(subscriptionPauses).values({
                subscriptionId,
                reason: 'COURTESY',
                startsAt: new Date(NOW.getTime() - 86_400_000)
            });
        });

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(result).toMatchObject({ cancelled: 0, kept: 1 });
        expect(await statusOf(pack.instanceId)).toBe('ACTIVE');
    });

    it('skips a LISTING pack on a deleted listing without aborting the rest', async () => {
        const h = harness();
        const userId = await newOwner();
        const good = await oneTimePack({ userId });
        const orphanListingId = crypto.randomUUID();
        const stuck = await oneTimePack({
            userId,
            scopeType: 'LISTING',
            targetId: orphanListingId
        });

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(result).toMatchObject({ cancelled: 1, skipped: 1, failed: 0 });
        expect(await statusOf(good.instanceId)).toBe('CANCELLED');
        expect(await statusOf(stuck.instanceId)).toBe('ACTIVE');
    });

    it('B1: the retry pass finds expired trials with live packs inside the lookback only', async () => {
        const h = harness();
        const lapsed = await newOwner();
        const old = await newOwner();
        const none = await newOwner();
        await oneTimePack({ userId: lapsed });
        await oneTimePack({ userId: old });
        for (const [ownerId, daysAgo] of [
            [lapsed, 2],
            [old, 40],
            [none, 2]
        ] as const) {
            await trialFixture({ ownerId, vertical: LAPSED });
            await getServiceTestDb()
                .update(trials)
                .set({
                    status: 'TRIAL_EXPIRED',
                    endsAt: new Date(NOW.getTime() - daysAgo * 86_400_000)
                })
                .where(eq(trials.userId, ownerId));
        }

        const pairs = await findLapsedTrialsWithLivePacks({
            now: NOW,
            lookbackDays: 30,
            limit: 100
        });

        expect(pairs.filter((pair) => pair.userId === lapsed)).toEqual([
            { userId: lapsed, vertical: LAPSED }
        ]);
        expect(pairs.some((pair) => pair.userId === old)).toBe(false);
        expect(pairs.some((pair) => pair.userId === none)).toBe(false);
        const result = await cancelPacksOnTrialLapse({ userId: lapsed, vertical: LAPSED }, h.ports);
        expect(result.cancelled).toBe(1);
        expect(
            (await findLapsedTrialsWithLivePacks({ now: NOW, lookbackDays: 30, limit: 100 })).some(
                (pair) => pair.userId === lapsed
            )
        ).toBe(false);
    });
    it('a statement error on one pack rolls back only its savepoint: the other is cancelled and the mail commits', async () => {
        const h = harness();
        const userId = await newOwner();
        const poisoned = await getServiceTestDb().transaction(async (raw) =>
            seedOrphanInstance(raw as unknown as DrizzleClient, {
                ownerId: userId,
                scopeType: 'USER',
                compatibleVerticals: [LAPSED, POISON],
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ'
            })
        );
        const healthy = await oneTimePack({ userId });

        const result = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);

        expect(result).toMatchObject({ cancelled: 1, failed: 1 });
        expect(await statusOf(poisoned.instanceId)).toBe('ACTIVE');
        expect(await statusOf(healthy.instanceId)).toBe('CANCELLED');
        const mails = await mailsOf(userId, TRIAL_MAIL);
        expect(mails).toHaveLength(1);
        const named = (mails[0]?.payload as { packs: { addonInstanceId: string }[] }).packs;
        expect(named.map((pack) => pack.addonInstanceId)).toEqual([healthy.instanceId]);
        // The outer transaction is healthy: a later act on the same owner still works.
        const again = await cancelPacksOnTrialLapse({ userId, vertical: LAPSED }, h.ports);
        expect(again).toMatchObject({ cancelled: 0, failed: 1 });
    });

    it('starvation: the retry pass leaves out pairs a plan holds and packs of other verticals', async () => {
        const planHeld = await newOwner();
        const elsewhere = await newOwner();
        await oneTimePack({ userId: planHeld });
        await getServiceTestDb().transaction(async (raw) => {
            await seedPrincipal(raw as unknown as DrizzleClient, {
                userId: planHeld,
                vertical: LAPSED,
                status: 'ACTIVE'
            });
            await seedOrphanInstance(raw as unknown as DrizzleClient, {
                ownerId: elsewhere,
                scopeType: 'USER',
                compatibleVerticals: ['accommodation'],
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ'
            });
        });
        for (const ownerId of [planHeld, elsewhere]) {
            await trialFixture({ ownerId, vertical: LAPSED });
            await getServiceTestDb()
                .update(trials)
                .set({ status: 'TRIAL_EXPIRED', endsAt: new Date(NOW.getTime() - 86_400_000) })
                .where(eq(trials.userId, ownerId));
        }

        const pairs = await findLapsedTrialsWithLivePacks({
            now: NOW,
            lookbackDays: 30,
            limit: 100
        });

        expect(pairs.some((pair) => pair.userId === planHeld)).toBe(false);
        expect(pairs.some((pair) => pair.userId === elsewhere)).toBe(false);
    });
});
