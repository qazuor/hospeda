import { addonInstances, eq, payments, providerLinks, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    type ActivateCreditedPendingAddonsPorts,
    activateCreditedPendingAddons
} from '../../../src/services/billing/addon/activate-credited-pending-addons.service';
import { purchaseAddon } from '../../../src/services/billing/addon/purchase-addon.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { payingPrincipal } from './support/addon-a2-fixtures';
import { purchaseFixture, retirePurchaseFixtures } from './support/addon-purchase-fixtures';

const HOUR = 3_600_000;
afterEach(async () => {
    vi.restoreAllMocks();
    await retirePurchaseFixtures();
});
afterAll(closeServiceTestPool);

/** A recurring addon bought through the real purchase, still waiting for its authorization notice. */
async function pendingAddon() {
    const f = await purchaseFixture({ chargeKind: 'PERIODICO' });
    await payingPrincipal(f);
    const bought = await purchaseAddon(f.input(), f.ports);
    if (bought.outcome !== 'CREATED') throw new Error(`Purchase returned ${bought.outcome}`);
    const instance = async () => {
        const [row] = await getServiceTestDb()
            .select()
            .from(addonInstances)
            .where(eq(addonInstances.id, bought.instanceId));
        if (!row?.complementSubscriptionId) throw new Error('Recurring addon missing');
        return { ...row, complementId: row.complementSubscriptionId };
    };
    const { complementId, createdAt } = await instance();
    const [link] = await getServiceTestDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, complementId));
    if (!link) throw new Error('Link missing');
    const emitCoverageChanged = vi.fn(async (_notice: { readonly userId: string }) => {});
    const ports = {
        ...f.ports,
        provider: f.fake,
        complements: f.ports,
        coverageNotices: { emitCoverageChanged }
    } as unknown as ActivateCreditedPendingAddonsPorts;
    return {
        f,
        createdAt,
        authorizationId: link.providerId,
        emitCoverageChanged,
        pay: async (status = 'SUCCEEDED') => {
            await getServiceTestDb()
                .insert(payments)
                .values({
                    subscriptionId: complementId,
                    amount: 250000,
                    currency: 'ARS',
                    status,
                    provider: 'fake',
                    providerFactId: `recovery-${crypto.randomUUID()}`,
                    factAt: createdAt
                });
        },
        run: () => activateCreditedPendingAddons(100, ports),
        statuses: async () => {
            const [complement] = await getServiceTestDb()
                .select({ status: subscriptions.status })
                .from(subscriptions)
                .where(eq(subscriptions.id, complementId));
            return [(await instance()).status, complement?.status];
        }
    };
}

const PENDING = ['PENDING_AUTHORIZATION', 'PENDING_AUTHORIZATION'];

describe('HOS-4526 a paid addon whose authorization notice never arrived', () => {
    it('is activated with its subscription, once, and tells the listeners', async () => {
        const s = await pendingAddon();
        await s.f.fake.approve({ authorizationId: s.authorizationId });
        await s.pay();
        const cancel = vi.spyOn(s.f.fake, 'cancel');

        await s.run();
        await s.run();

        expect(await s.statuses()).toEqual(['ACTIVE', 'ACTIVE']);
        const notices = s.emitCoverageChanged.mock.calls.filter(
            ([notice]) => notice.userId === s.f.ownerId
        );
        expect(notices.length).toBeGreaterThan(0);
        expect(new Set(notices.map(([notice]) => JSON.stringify(notice))).size).toBe(
            notices.length
        );
        expect(cancel).not.toHaveBeenCalled();
    });

    it.each([
        null,
        'PENDING',
        'REFUNDED'
    ])('is not even read at the provider without a credited payment (%s)', async (status) => {
        const s = await pendingAddon();
        await s.f.fake.approve({ authorizationId: s.authorizationId });
        if (status) await s.pay(status);
        const read = vi.spyOn(s.f.fake, 'readAuthorization');

        await s.run();

        expect(await s.statuses()).toEqual(PENDING);
        expect(read).not.toHaveBeenCalledWith({ authorizationId: s.authorizationId });
    });

    it('is left pending, never cancelled, while the provider does not report it active', async () => {
        const s = await pendingAddon();
        await s.pay();
        const cancel = vi.spyOn(s.f.fake, 'cancel');

        const result = await s.run();

        expect(result.notActive).toBeGreaterThanOrEqual(1);
        expect(await s.statuses()).toEqual(PENDING);
        expect(cancel).not.toHaveBeenCalled();
    });

    it('is left to the expiry pass once its window ended', async () => {
        const s = await pendingAddon();
        await s.f.fake.approve({ authorizationId: s.authorizationId });
        await s.pay();
        s.f.advanceTo(new Date(s.createdAt.getTime() + 73 * HOUR));

        await s.run();

        expect(await s.statuses()).toEqual(PENDING);
    });

    it('a failed provider read is counted and the next pass recovers it', async () => {
        const s = await pendingAddon();
        await s.f.fake.approve({ authorizationId: s.authorizationId });
        await s.pay();
        vi.spyOn(s.f.fake, 'readAuthorization').mockRejectedValueOnce(new Error('provider down'));

        const result = await s.run();
        expect(result.failed).toBeGreaterThanOrEqual(1);
        expect(await s.statuses()).toEqual(PENDING);

        await s.run();
        expect(await s.statuses()).toEqual(['ACTIVE', 'ACTIVE']);
    });
});
