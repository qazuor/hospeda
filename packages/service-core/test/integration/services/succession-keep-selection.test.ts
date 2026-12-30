/**
 * HOS-55, U10.6b (AC-16.8): a downgrade that also changes the billing cycle is a succession, and
 * the choice of what stays published travels in the successor. Here: when it is checked, which one
 * wins on a retry, and when the step runs. What it does to the listings is in
 * `apps/api/test/integration/billing/succession-keep-selection.integration.test.ts`.
 */
import {
    accommodations,
    accommodationUnits,
    eq,
    inArray,
    providerLinks,
    subscriptions
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { clearSuccessorLink } from '../../../src/services/billing/subscription/succession-close-writes.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedDowngrade, seedUnits, times } from './support/downgrade-units-fixtures.js';
import { retirePlanChanges, seedPlanChangePublications } from './support/plan-change-fixtures.js';
import { scheduledChangesOf } from './support/scheduled-change-fixtures.js';
import { successionClock } from './support/succession-fixtures.js';

const LISTINGS = 'max_accommodations';
const COMPLEX = 'max_complex_units';

afterEach(async () => {
    vi.restoreAllMocks();
    await retirePlanChanges();
});
afterAll(closeServiceTestPool);

type Change = Parameters<typeof seedDowngrade>[0];

/** An owner on an annual plan with 4 published units that asks for a monthly one of 2. */
async function seedCrossing(change: Partial<Change> = {}) {
    const downgrade = await seedDowngrade({
        listings: null,
        units: { [COMPLEX]: 2 },
        sourceCycle: 'annual',
        ...change
    });
    const { seeded } = downgrade;
    const { ids, accommodationId } = await seedUnits({
        seeded,
        family: 'COMPLEX',
        units: times(4)
    });
    const successors = () =>
        getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.succeedsId, seeded.predecessor.id))
            .orderBy(subscriptions.createdAt);
    const pending = async () =>
        (await successors()).find(({ status }) => status === 'PENDING_AUTHORIZATION');
    return { ...downgrade, ids, accommodationId, successors, pending };
}

type Crossing = Awaited<ReturnType<typeof seedCrossing>>;

/** Asks for the change and gets the checkout. */
async function openCheckout(crossing: Crossing, keepSelection?: Record<string, string[]>) {
    const result = await crossing.ask(keepSelection);
    if (result.path !== 'SUCCESSION') throw new Error(`Got ${JSON.stringify(result)}`);
    return result;
}

/** What runs after the activation, in order. */
function activationSpies(reconcile: () => Promise<void> = async () => undefined) {
    const calls: { readonly name: string; readonly input: unknown }[] = [];
    return {
        calls,
        ports: {
            surplusStep: {
                reconcile: async (input: unknown) => {
                    calls.push({ name: 'step', input });
                    await reconcile();
                }
            },
            coverageNotices: {
                emitCoverageChanged: async (input: unknown) => {
                    calls.push({ name: 'notice', input });
                }
            }
        }
    };
}

async function approve(crossing: Crossing, subscriptionId: string) {
    const [link] = await getServiceTestDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, subscriptionId));
    await crossing.seeded.fake.approve({ authorizationId: link?.providerId ?? '' });
}

describe('asking for a lower plan with another cycle', () => {
    it('stores the choice in the successor and changes nothing yet', async () => {
        const crossing = await seedCrossing();
        const { seeded, ids, accommodationId } = crossing;
        const read = async () => ({
            units: await getServiceTestDb()
                .select()
                .from(accommodationUnits)
                .where(inArray(accommodationUnits.id, ids))
                .orderBy(accommodationUnits.id),
            listing: await getServiceTestDb()
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, accommodationId))
        });
        const before = await read();
        const chosen = { [COMPLEX]: [ids[2]!, ids[3]!] };

        const result = await openCheckout(crossing, chosen);

        expect(await crossing.successors()).toMatchObject([
            { id: result.subscriptionId, status: 'PENDING_AUTHORIZATION', keepSelection: chosen }
        ]);
        expect(JSON.stringify(result)).not.toContain(ids[2]);
        expect(await scheduledChangesOf(seeded.predecessor.id)).toHaveLength(0);
        expect(await read()).toEqual(before);
    });

    it('stores it too when the predecessor was suspended and its authorization cancelled', async () => {
        const crossing = await seedCrossing({ status: 'SUSPENDED', providerState: 'cancelled' });
        const chosen = { [COMPLEX]: [crossing.ids[3]!] };

        await openCheckout(crossing, chosen);

        expect((await crossing.pending())?.keepSelection).toEqual(chosen);
    });

    it('refuses a bad choice without a provider call or a row', async () => {
        const crossing = await seedCrossing();
        const { seeded, ids } = crossing;
        const { fake } = seeded;
        const calls = [
            vi.spyOn(fake, 'authorize'),
            vi.spyOn(fake, 'readAuthorization'),
            vi.spyOn(fake, 'changeAmount'),
            vi.spyOn(fake, 'cancel')
        ];
        const cases = [
            [{ [COMPLEX]: ids.slice(0, 3) }, { limitKey: COMPLEX, reason: 'OVER_LIMIT' }],
            [{ [COMPLEX]: [crypto.randomUUID()] }, { limitKey: COMPLEX, reason: 'NOT_FOUND' }],
            [{ other: [] }, { limitKey: null, reason: 'UNKNOWN_LIMIT_KEY' }]
        ] as const;
        for (const [selection, details] of cases) {
            expect(await crossing.ask(selection as never)).toEqual({
                path: 'REJECTED',
                reason: 'KEEP_SELECTION_INVALID',
                details
            });
        }
        for (const call of calls) expect(call).not.toHaveBeenCalled();
        expect(await crossing.successors()).toEqual([]);
    });

    it('checks a choice with nothing left over, and does not store it', async () => {
        const crossing = await seedCrossing({ units: { [COMPLEX]: 10 } });

        expect(await crossing.ask({ [COMPLEX]: [crypto.randomUUID()] })).toMatchObject({
            reason: 'KEEP_SELECTION_INVALID'
        });
        await openCheckout(crossing, { [COMPLEX]: [crossing.ids[3]!] });

        expect((await crossing.pending())?.keepSelection).toBeNull();
    });

    it('a change that lowers nothing ignores the choice, as before', async () => {
        const crossing = await seedCrossing();
        const { seeded, target } = crossing;
        seeded.verticals.setChangeDirection({
            fromPlanVersionId: seeded.planVersionId,
            toPlanVersionId: target.planVersionId,
            direction: 'UP'
        });

        await openCheckout(crossing, { [COMPLEX]: [crypto.randomUUID()] });

        expect((await crossing.pending())?.keepSelection).toBeNull();
    });
});

describe('which choice wins when the change is asked for again', () => {
    const again = [
        { title: 'another choice replaces it', pick: 1, expected: 1 },
        { title: 'without the field, the confirmed one stays', pick: null, expected: 0 },
        { title: 'an empty choice clears it', pick: 'EMPTY', expected: null }
    ] as const;
    const choose = (
        ids: readonly string[],
        pick: (typeof again)[number]['pick']
    ): Record<string, string[]> | undefined => {
        if (pick === null) return undefined;
        return pick === 'EMPTY' ? {} : { [COMPLEX]: [ids[pick]!] };
    };
    const stored = (ids: readonly string[], index: number | null) =>
        index === null ? null : { [COMPLEX]: [ids[index]!] };

    it.each(again)('after the provider refused the checkout: $title', async (row) => {
        const crossing = await seedCrossing();
        const { ids, seeded } = crossing;
        vi.spyOn(seeded.fake, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'authorize',
                message: 'payer_email is required'
            })
        );
        await expect(crossing.ask({ [COMPLEX]: [ids[0]!] })).rejects.toMatchObject({
            code: 'REJECTED'
        });

        await openCheckout(crossing, choose(ids, row.pick));

        const successors = await crossing.successors();
        expect(successors).toHaveLength(1);
        expect(successors[0]?.keepSelection).toEqual(stored(ids, row.expected));
    });

    it.each(again)('when the checkout is replaced by a new one: $title', async (row) => {
        const crossing = await seedCrossing();
        const { ids, seeded } = crossing;
        seeded.fake.restoreLie({ lie: 'M1' });
        const notApplied = { reason: 'CREATION_NOT_APPLIED' };
        await expect(crossing.ask({ [COMPLEX]: [ids[0]!] })).rejects.toMatchObject(notApplied);

        await expect(crossing.ask(choose(ids, row.pick))).rejects.toMatchObject(notApplied);

        const successors = await crossing.successors();
        expect(successors.map(({ status }) => status).sort()).toEqual([
            'ABANDONED',
            'PENDING_AUTHORIZATION'
        ]);
        expect((await crossing.pending())?.keepSelection).toEqual(stored(ids, row.expected));
    });

    it('with the checkout open the new one is refused out loud, and the first stays', async () => {
        const crossing = await seedCrossing();
        const { ids } = crossing;
        await openCheckout(crossing, { [COMPLEX]: [ids[0]!] });

        await expect(crossing.ask({ [COMPLEX]: [ids[1]!] })).rejects.toMatchObject({
            reason: 'SUCCESSION_IN_PROGRESS'
        });

        const successors = await crossing.successors();
        expect(successors).toHaveLength(1);
        expect(successors[0]?.keepSelection).toEqual({ [COMPLEX]: [ids[0]!] });
    });
});

describe('when the successor is authorized', () => {
    async function authorized(
        keepSelection?: (ids: readonly string[]) => Record<string, string[]>
    ) {
        const crossing = await seedCrossing();
        const { subscriptionId } = await openCheckout(crossing, keepSelection?.(crossing.ids));
        await approve(crossing, subscriptionId);
        return { crossing, subscriptionId };
    }

    it('runs the step once, before the coverage notice', async () => {
        const { crossing, subscriptionId } = await authorized((ids) => ({ [COMPLEX]: [ids[3]!] }));
        const { calls, ports } = activationSpies();
        const all = { ...crossing.seeded.ports, ...ports };

        expect((await activateSubscription(subscriptionId, all)).activated).toBe(true);
        // The same authorization, told twice.
        expect((await activateSubscription(subscriptionId, all)).activated).toBe(false);

        expect(calls).toEqual([
            {
                name: 'step',
                input: {
                    userId: crossing.seeded.user.id,
                    vertical: 'accommodation',
                    keepListingIds: [],
                    keepUnitIds: [crossing.ids[3]]
                }
            },
            { name: 'notice', input: expect.objectContaining({ change: 'CHANGED' }) }
        ]);
    });

    it('does not run without a choice', async () => {
        const { crossing, subscriptionId } = await authorized();
        const { calls, ports } = activationSpies();

        await activateSubscription(subscriptionId, { ...crossing.seeded.ports, ...ports });

        expect(calls.map(({ name }) => name)).toEqual(['notice']);
    });

    it.each([
        'fails',
        'is not registered'
    ])('the activation stands when the step %s', async (how) => {
        const { crossing, subscriptionId } = await authorized((ids) => ({ [COMPLEX]: [ids[3]!] }));
        const { calls, ports } = activationSpies(async () => {
            throw new Error('step failed');
        });

        const result = await activateSubscription(subscriptionId, {
            ...crossing.seeded.ports,
            coverageNotices: ports.coverageNotices,
            ...(how === 'fails' ? { surplusStep: ports.surplusStep } : {})
        });

        expect(result.activated).toBe(true);
        expect(calls.at(-1)?.name).toBe('notice');
        expect((await crossing.successors())[0]?.status).toBe('ACTIVE');
    });

    it('runs too when the predecessor ended before the authorization and the link is gone', async () => {
        const { crossing, subscriptionId } = await authorized((ids) => ({ [COMPLEX]: [ids[3]!] }));
        const { predecessor } = crossing.seeded;
        const db = getServiceTestDb();
        await db
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, predecessor.id));
        await clearSuccessorLink({
            predecessorId: predecessor.id,
            successorId: subscriptionId,
            successorStatus: 'PENDING_AUTHORIZATION',
            now: successionClock.now(),
            tx: db as never
        });
        const { calls, ports } = activationSpies();

        await activateSubscription(subscriptionId, { ...crossing.seeded.ports, ...ports });

        expect(calls.map(({ name }) => name)).toEqual(['step', 'notice']);
        expect(calls[0]?.input).toMatchObject({ keepUnitIds: [crossing.ids[3]] });
        // The fixtures find the successor by its link.
        await db
            .update(subscriptions)
            .set({ succeedsId: predecessor.id })
            .where(eq(subscriptions.id, subscriptionId));
    });

    it('an abandoned checkout never applies its choice, not even if it is paid later', async () => {
        const crossing = await seedCrossing();
        const { subscriptionId } = await openCheckout(crossing, {
            [COMPLEX]: [crossing.ids[3]!]
        });
        const { calls, ports } = activationSpies();
        const later = new Date(successionClock.now().getTime() + 10 * 86_400_000);
        await getServiceTestDb()
            .update(subscriptions)
            .set({ authorizationWindowEndsAt: new Date(successionClock.now().getTime() - 1) })
            .where(eq(subscriptions.id, subscriptionId));
        const all = { ...crossing.seeded.ports, ...ports };

        await expireAuthorizationWindows(1000, { ...all, clock: successionClock });
        expect((await crossing.successors())[0]?.status).toBe('ABANDONED');
        expect(
            (await activateSubscription(subscriptionId, { ...all, clock: { now: () => later } }))
                .activated
        ).toBe(false);

        expect(calls.filter(({ name }) => name === 'step')).toEqual([]);
    });
});

it('a choice of common listings travels the same way', async () => {
    const crossing = await seedCrossing({ listings: 1, units: { [COMPLEX]: 10 } });
    const listings = await seedPlanChangePublications({
        userId: crossing.seeded.user.id,
        statuses: [PublicationStatusEnum.PUBLISHED, PublicationStatusEnum.PUBLISHED]
    });
    const chosen = { [LISTINGS]: [listings[1]!] };

    await openCheckout(crossing, chosen);

    expect((await crossing.pending())?.keepSelection).toEqual(chosen);
});
