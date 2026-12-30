/**
 * HOS-4523 (billing core): the addons of an owner whose plan checkout ended without a plan, over
 * COMMITTED rows, because the pass opens its own transactions.
 */
import {
    addonInstances,
    type DrizzleClient,
    eq,
    inArray,
    providerLinks,
    refunds,
    subscriptions,
    trials
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
    CLOSED_CHECKOUT_ADDONS_LOOKBACK_DAYS,
    cancelAddonsAfterClosedCheckouts
} from '../../../src/services/billing/addon/cancel-addons-after-closed-checkout.service';
import type { CancelPacksOnTrialLapsePorts } from '../../../src/services/billing/addon/cancel-packs-on-trial-lapse.service';
import { seedAgreement } from './agreement-fixtures';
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

// A trigger stamps `updated_at` with the database clock, so the pass runs at the real instant.
const NOW = new Date();
const DAY_MS = 86_400_000;
const VERTICAL = 'venue';

const inTx = <T>(work: (tx: DrizzleClient) => Promise<T>) =>
    getServiceTestDb().transaction(async (raw) => work(raw as unknown as DrizzleClient));

function harness(now: Date = NOW) {
    const fake = new FakePaymentProvider({
        idNamespace: crypto.randomUUID(),
        clock: { now: () => NOW },
        honestAbout: [{ lie: 'M1', why: 'the complement needs an applied preapproval' }]
    });
    const anchors = new Set<string>();
    const broken = new Set<string>();
    const emitCoverageChanged = vi.fn(async (_notice: { readonly userId: string }) => {});
    const ports: CancelPacksOnTrialLapsePorts = {
        orphanhood: {
            addonPolicy: addonPolicyFromTx(getServiceTestDb()),
            listing: async () => {
                throw new Error('no listing addon is seeded here');
            },
            liveAnchors: {
                async hasLiveAnchor({ userId }) {
                    if (broken.has(userId)) throw new Error('anchor read failed');
                    return anchors.has(userId);
                }
            }
        },
        coverageNotices: { emitCoverageChanged },
        provider: fake,
        clock: { now: () => now },
        beforeCancelNotice: { beforeCancel: async () => 'SENT' }
    };
    return { fake, ports, anchors, broken, emitCoverageChanged };
}

const newOwner = async () => (await inTx((tx) => seedOrphanOwner(tx))).userId;

/** A plan checkout in `status`, last written now. */
async function checkout(input: {
    readonly userId: string;
    readonly status: string;
    readonly vertical?: string;
}): Promise<string> {
    const { subscriptionId } = await inTx((tx) =>
        seedPrincipal(tx, {
            userId: input.userId,
            vertical: input.vertical ?? VERTICAL,
            status: input.status
        })
    );
    return subscriptionId;
}

const oneTimeAddon = async (userId: string, compatibleVerticals: readonly string[] = [VERTICAL]) =>
    (
        await inTx((tx) =>
            seedOrphanInstance(tx, {
                ownerId: userId,
                scopeType: 'USER',
                compatibleVerticals,
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ'
            })
        )
    ).instanceId;

const statusOf = async (instanceId: string) =>
    (
        await getServiceTestDb()
            .select({ status: addonInstances.status })
            .from(addonInstances)
            .where(eq(addonInstances.id, instanceId))
    )[0]?.status;

describe('HOS-4523 addons left without a plan by a closed plan checkout', () => {
    it('keeps existing addons while an agreement child holds the vertical, without changing the agreement', async () => {
        const h = harness();
        const userId = await newOwner();
        await checkout({ userId, status: 'ABANDONED' });
        const agreement = await inTx((tx) =>
            seedAgreement({ tx, userId, state: 'ACTIVE', lines: [{ vertical: VERTICAL }] })
        );
        const instanceId = await oneTimeAddon(userId);

        await cancelAddonsAfterClosedCheckouts(100, h.ports);

        expect(await statusOf(instanceId)).toBe('ACTIVE');
        const rows = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(inArray(subscriptions.id, [agreement.payerId, ...agreement.childIds]));
        expect(rows.map((row) => row.status)).toEqual(['ACTIVE', 'ACTIVE']);
    });

    it.each([
        'ABANDONED',
        'CHARGE_DECLINED'
    ])('cancels a paid recurring addon and its preapproval once after %s, without a refund', async (status) => {
        const h = harness();
        const userId = await newOwner();
        const { authorizationId } = await h.fake.authorize({
            reference: `closed-${crypto.randomUUID()}`,
            amount: { amountMinor: 500000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'closed checkout addon',
            returnUrl: 'https://example.test/return',
            payerEmail: `payer-${crypto.randomUUID()}@example.test`
        });
        await h.fake.approve({ authorizationId });
        const seeded = await inTx(async (tx) => {
            const { subscriptionId } = await seedComplement(tx, {
                userId,
                vertical: VERTICAL,
                status: 'ACTIVE',
                withLink: false
            });
            await tx.insert(providerLinks).values({
                subscriptionId,
                provider: 'MERCADO_PAGO',
                providerId: authorizationId
            });
            const { instanceId } = await seedOrphanInstance(tx, {
                ownerId: userId,
                scopeType: 'USER',
                compatibleVerticals: [VERTICAL],
                status: 'ACTIVE',
                complementSubscriptionId: subscriptionId
            });
            const factAt = new Date(NOW.getTime() - 3 * DAY_MS);
            const { paymentId } = await seedComplementCharge(tx, {
                subscriptionId,
                factAt,
                coveredPeriodStart: factAt
            });
            return { subscriptionId, instanceId, paymentId };
        });
        await checkout({ userId, status });
        const cancel = vi.spyOn(h.fake, 'cancel');

        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        await cancelAddonsAfterClosedCheckouts(100, h.ports);

        expect(await statusOf(seeded.instanceId)).toBe('CANCELLED');
        const [complement] = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, seeded.subscriptionId));
        expect(complement?.status).toBe('CANCELLED');
        expect(
            cancel.mock.calls.filter(([call]) => call.authorizationId === authorizationId)
        ).toHaveLength(1);
        expect(
            h.emitCoverageChanged.mock.calls.filter(([notice]) => notice.userId === userId)
        ).toHaveLength(1);
        expect(
            await getServiceTestDb()
                .select()
                .from(refunds)
                .where(eq(refunds.paymentId, seeded.paymentId))
        ).toEqual([]);
    });

    it('keeps the addon while a new checkout is open, and cancels it once that one closes too', async () => {
        const h = harness();
        const userId = await newOwner();
        const addon = await oneTimeAddon(userId);
        await checkout({ userId, status: 'ABANDONED' });
        const retry = await checkout({ userId, status: 'PENDING_AUTHORIZATION' });

        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        expect(await statusOf(addon)).toBe('ACTIVE');

        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CHARGE_DECLINED' })
            .where(eq(subscriptions.id, retry));
        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        expect(await statusOf(addon)).toBe('CANCELLED');
    });

    it('keeps the addon while a trial is running', async () => {
        const h = harness();
        const userId = await newOwner();
        const addon = await oneTimeAddon(userId);
        await trialFixture({ ownerId: userId, vertical: VERTICAL });
        await checkout({ userId, status: 'ABANDONED' });

        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        expect(await statusOf(addon)).toBe('ACTIVE');

        await getServiceTestDb()
            .update(trials)
            .set({ status: 'TRIAL_EXPIRED', endsAt: NOW })
            .where(eq(trials.userId, userId));
        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        expect(await statusOf(addon)).toBe('CANCELLED');
    });

    it('keeps the addon while a live grant or a plan in another compatible vertical holds it', async () => {
        const h = harness();
        const granted = await newOwner();
        const elsewhere = await newOwner();
        h.anchors.add(granted);
        const grantedAddon = await oneTimeAddon(granted);
        const elsewhereAddon = await oneTimeAddon(elsewhere, [VERTICAL, 'experience']);
        await checkout({ userId: granted, status: 'ABANDONED' });
        await checkout({ userId: elsewhere, status: 'ABANDONED' });
        await checkout({ userId: elsewhere, status: 'ACTIVE', vertical: 'experience' });

        await cancelAddonsAfterClosedCheckouts(100, h.ports);

        expect(await statusOf(grantedAddon)).toBe('ACTIVE');
        expect(await statusOf(elsewhereAddon)).toBe('ACTIVE');
    });

    it('cancels an addon tied to the old plan when the plan change that kept it is abandoned', async () => {
        const h = harness();
        const userId = await newOwner();
        const { addon, successorId } = await inTx(async (tx) => {
            const old = await seedPrincipal(tx, {
                userId,
                vertical: VERTICAL,
                status: 'CANCELLED'
            });
            const next = await seedPrincipal(tx, {
                userId,
                vertical: VERTICAL,
                status: 'PENDING_AUTHORIZATION',
                succeedsId: old.subscriptionId
            });
            const { instanceId } = await seedOrphanInstance(tx, {
                ownerId: userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: [VERTICAL],
                status: 'ACTIVE',
                chargeKind: 'UNA_VEZ',
                targetId: old.subscriptionId
            });
            return { addon: instanceId, successorId: next.subscriptionId };
        });
        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        expect(await statusOf(addon)).toBe('ACTIVE');

        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, successorId));
        await cancelAddonsAfterClosedCheckouts(100, h.ports);

        expect(await statusOf(addon)).toBe('CANCELLED');
    });

    it('one owner failing does not stop the others, and is retried on the next pass', async () => {
        const h = harness();
        const failing = await newOwner();
        const healthy = await newOwner();
        h.broken.add(failing);
        const failingAddon = await oneTimeAddon(failing);
        const healthyAddon = await oneTimeAddon(healthy);
        await checkout({ userId: failing, status: 'ABANDONED' });
        await checkout({ userId: healthy, status: 'ABANDONED' });

        const first = await cancelAddonsAfterClosedCheckouts(100, h.ports);

        expect(first.failed).toBeGreaterThanOrEqual(1);
        expect(await statusOf(failingAddon)).toBe('ACTIVE');
        expect(await statusOf(healthyAddon)).toBe('CANCELLED');
        h.broken.delete(failing);
        await cancelAddonsAfterClosedCheckouts(100, h.ports);
        expect(await statusOf(failingAddon)).toBe('CANCELLED');
    });

    it('does not examine a checkout that closed before the lookback', async () => {
        const days = (count: number) => new Date(NOW.getTime() + count * DAY_MS);
        const userId = await newOwner();
        const addon = await oneTimeAddon(userId);
        await checkout({ userId, status: 'ABANDONED' });

        const late = harness(days(CLOSED_CHECKOUT_ADDONS_LOOKBACK_DAYS + 1));
        await cancelAddonsAfterClosedCheckouts(100, late.ports);
        expect(await statusOf(addon)).toBe('ACTIVE');

        const inTime = harness(days(CLOSED_CHECKOUT_ADDONS_LOOKBACK_DAYS - 1));
        await cancelAddonsAfterClosedCheckouts(100, inTime.ports);
        expect(await statusOf(addon)).toBe('CANCELLED');
    });
});
