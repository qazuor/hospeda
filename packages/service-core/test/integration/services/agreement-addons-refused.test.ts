/** HOS-3585 (AC-7.3, AC-7.7): the add-on purchase against a real agreement. */
import { addonInstances, eq, inArray, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { purchaseAddon } from '../../../src/services/billing/addon/purchase-addon.service.js';
import { type AgreementFixtureState, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    principalFixture,
    purchaseFixture,
    retirePurchaseFixtures
} from './support/addon-purchase-fixtures.js';

const LIVE_STATES: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
];
const REFUSED = { outcome: 'REFUSED', reason: 'AGREEMENT_ADDONS_NOT_AVAILABLE' } as const;
const owners: string[] = [];

afterEach(async () => {
    const ids = owners.splice(0);
    if (ids.length > 0)
        await getServiceTestDb()
            .update(subscriptions)
            .set({
                status: 'CANCELLED',
                graceStartedAt: null,
                graceEndsAt: null,
                serviceEndsAt: null
            })
            .where(inArray(subscriptions.userId, ids));
    await retirePurchaseFixtures();
});
afterAll(closeServiceTestPool);

/** The purchase fixture with an agreement on accommodation, and a provider nobody may call. */
async function fixture(input: {
    readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
    readonly verticals?: readonly string[];
    readonly state?: AgreementFixtureState;
}) {
    const f = await purchaseFixture({
        scopeType: input.scopeType,
        ...(input.verticals ? { verticals: input.verticals } : {})
    });
    owners.push(f.ownerId);
    const { childIds } = await getServiceTestDb().transaction((tx) =>
        seedAgreement({
            tx,
            userId: f.ownerId,
            state: input.state ?? 'ACTIVE',
            lines: [{ vertical: 'accommodation' }]
        })
    );
    const calls: string[] = [];
    const provider = new Proxy(f.ports.provider, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key, target);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
                calls.push(String(key));
                return Reflect.apply(value, target, args);
            };
        }
    });
    return { ...f, childId: childIds[0] as string, calls, ports: { ...f.ports, provider } };
}

async function instances(ownerId: string) {
    return getServiceTestDb()
        .select({ id: addonInstances.id })
        .from(addonInstances)
        .where(eq(addonInstances.ownerId, ownerId));
}

describe('add-on purchase on an agreement vertical', () => {
    it.each(LIVE_STATES)('refuses the %s child as target, creating nothing', async (state) => {
        const f = await fixture({ scopeType: 'VERTICAL_SUBSCRIPTION', state });

        const result = await purchaseAddon(f.input(crypto.randomUUID(), f.childId), f.ports);

        expect(result).toEqual(REFUSED);
        expect(await instances(f.ownerId)).toEqual([]);
        expect(f.calls).toEqual([]);
    });

    it('refuses a listing of the agreement vertical, creating nothing', async () => {
        const f = await fixture({ scopeType: 'LISTING' });
        const listingId = crypto.randomUUID();
        f.setListing(listingId, {
            vertical: VerticalEnum.ACCOMMODATION,
            ownerId: f.ownerId,
            acceptsFeature: true
        });

        const result = await purchaseAddon(f.input(crypto.randomUUID(), listingId), f.ports);

        expect(result).toEqual(REFUSED);
        expect(await instances(f.ownerId)).toEqual([]);
        expect(f.calls).toEqual([]);
    });

    it('sells an account-wide add-on through the paid vertical outside the agreement', async () => {
        const f = await fixture({ scopeType: 'USER', verticals: ['accommodation', 'venue'] });

        expect(await purchaseAddon(f.input(), f.ports)).toEqual(REFUSED);
        expect(await instances(f.ownerId)).toEqual([]);
        expect(f.calls).toEqual([]);

        await principalFixture({ ownerId: f.ownerId, vertical: 'venue', credited: true });

        expect(await purchaseAddon(f.input(), f.ports)).toMatchObject({ outcome: 'CREATED' });
        expect(await instances(f.ownerId)).toHaveLength(1);
    });
});
