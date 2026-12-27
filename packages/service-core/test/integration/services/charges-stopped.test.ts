import { addonInstances, type DrizzleClient, eq, providerLinks, subscriptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { resolveChargesStopped } from '../../../src/services/billing/subscription/charges-stopped.js';
import { providerLinkCancellationSeen } from '../../../src/services/billing/subscription/provider-link-cancellation-seen.js';
import { readOwnEndedSubscriptions } from '../../../src/services/billing/subscription/read-own-ended-subscriptions.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedComplement, seedOrphanInstance } from './support/addon-orphan-fixtures.js';
import { cancelActiveNow } from './support/cancel-active-fixtures.js';
import {
    retireCancelDirectRows,
    seedDirectCancellation
} from './support/cancel-direct-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

const clock = { now: () => cancelActiveNow };
const vertical = 'accommodation';
const instances: string[] = [];

/** A subscription of the owner, suspended and still chargeable, cancelled through S23. */
async function cancelSuspended(arrange: (userId: string) => Promise<void> = async () => undefined) {
    const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
    const seeded = await seedDirectCancellation({ fake, status: 'SUSPENDED', preapproval: 'LIVE' });
    await arrange(seeded.userId);
    const unexpected = async () => {
        throw new Error('unexpected addon read');
    };
    const result = await cancelDirectSubscription(
        {
            actor: { id: seeded.userId, roles: [], permissions: [] },
            subscriptionId: seeded.subscriptionId
        },
        {
            provider: fake,
            clock,
            beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true }),
            coverageNotices: { emitCoverageChanged: async () => undefined },
            orphanhood: { addonPolicy: unexpected, listing: unexpected },
            cancellationSeen: providerLinkCancellationSeen
        }
    );
    if (result.outcome !== 'CANCELLED') throw new Error('Expected a cancellation');
    return { userId: seeded.userId, chargesStopped: result.chargesStopped };
}

/** An add-on the owner cancelled before; returns its complement subscription. */
async function seedCancelledAddon(input: {
    readonly userId: string;
    readonly vertical?: string;
    readonly withLink?: boolean;
}): Promise<string> {
    return getServiceTestDb().transaction(async (raw) => {
        const tx = raw as unknown as DrizzleClient;
        const { subscriptionId } = await seedComplement(tx, {
            userId: input.userId,
            vertical: input.vertical ?? vertical,
            status: 'CANCELLED',
            withLink: input.withLink
        });
        const { instanceId } = await seedOrphanInstance(tx, {
            ownerId: input.userId,
            scopeType: 'USER',
            compatibleVerticals: [input.vertical ?? vertical],
            status: 'CANCELLED',
            complementSubscriptionId: subscriptionId
        });
        instances.push(instanceId);
        return subscriptionId;
    });
}

/** An older principal of the owner that ended before, with or without a provider link. */
async function seedEndedPrincipal(input: {
    readonly userId: string;
    readonly withLink: boolean;
}): Promise<string> {
    const db = getServiceTestDb();
    const [current] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, input.userId));
    if (!current) throw new Error('Current principal missing');
    const [row] = await db
        .insert(subscriptions)
        .values({
            userId: input.userId,
            vertical,
            planVersionId: current.planVersionId,
            billingOptionId: current.billingOptionId,
            paymentMethod: 'CARD',
            status: 'CANCELLED',
            class: 'PRINCIPAL',
            serviceEndsAt: new Date('2026-01-01T00:00:00.000Z')
        })
        .returning({ id: subscriptions.id });
    if (!row) throw new Error('Ended principal missing');
    if (input.withLink)
        await db.insert(providerLinks).values({
            subscriptionId: row.id,
            provider: 'MERCADO_PAGO',
            providerId: `ended-${crypto.randomUUID()}`
        });
    return row.id;
}

const seenCancelled = (subscriptionId: string) =>
    providerLinkCancellationSeen.annotateCancellationSeen({
        subscriptionId,
        seenAt: cancelActiveNow
    });

/** Both readers of the rule, which must never disagree. */
async function readBoth(userId: string) {
    const [ended] = await readOwnEndedSubscriptions({ userId });
    return {
        ended: ended?.chargesStopped,
        act: await resolveChargesStopped({ userId, vertical })
    };
}

afterEach(async () => {
    for (const id of instances.splice(0))
        await getServiceTestDb().delete(addonInstances).where(eq(addonInstances.id, id));
    await retireCancelDirectRows();
});
afterAll(closeServiceTestPool);

describe('P-017 one rule for the charges that stopped', () => {
    it('is yes when the only authorization was read back as cancelled', async () => {
        const { userId, chargesStopped } = await cancelSuspended();

        expect(chargesStopped).toBe(true);
        expect(await readBoth(userId)).toEqual({ ended: true, act: true });
    });

    it('is no while an add-on cancelled earlier is unconfirmed, and yes once it is seen', async () => {
        let complementId = '';
        const { userId, chargesStopped } = await cancelSuspended(async (id) => {
            complementId = await seedCancelledAddon({ userId: id });
        });

        expect(chargesStopped).toBe(false);
        expect(await readBoth(userId)).toEqual({ ended: false, act: false });

        await seenCancelled(complementId);
        expect(await readBoth(userId)).toEqual({ ended: true, act: true });
    });

    it('is no while an older principal of the vertical is unconfirmed', async () => {
        let olderId = '';
        const { userId, chargesStopped } = await cancelSuspended(async (id) => {
            olderId = await seedEndedPrincipal({ userId: id, withLink: true });
        });

        expect(chargesStopped).toBe(false);
        expect(await readBoth(userId)).toEqual({ ended: false, act: false });

        await seenCancelled(olderId);
        expect(await readBoth(userId)).toEqual({ ended: true, act: true });
    });

    it('is no for a card principal without a provider link', async () => {
        const { chargesStopped } = await cancelSuspended(async (userId) => {
            await seedEndedPrincipal({ userId, withLink: false });
        });

        expect(chargesStopped).toBe(false);
    });

    it.each([
        ['without a provider link', { withLink: false }],
        ['of another vertical', { vertical: 'venue' }]
    ])('ignores a cancelled add-on %s', async (_label, addon) => {
        const { userId, chargesStopped } = await cancelSuspended(async (id) => {
            await seedCancelledAddon({ userId: id, ...addon });
        });

        expect(chargesStopped).toBe(true);
        expect(await readBoth(userId)).toEqual({ ended: true, act: true });
    });
});
