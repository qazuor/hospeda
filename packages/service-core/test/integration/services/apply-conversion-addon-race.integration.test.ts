/**
 * HOS-55 U13.8 — a paid add-on bought for an origin while its conversion is applied, with two real
 * connections: whoever goes second sees what the first one left.
 */
import { accommodations, eq, sql } from '@repo/db';
import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { APPLY_CONVERSION_STEPS } from '../../../src/services/accommodation-conversion';
import { purchaseAddon } from '../../../src/services/billing/addon/purchase-addon.service';
import { arrange, cleanConversions, NOW } from './apply-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { purchaseFixture, retirePurchaseFixtures } from './support/addon-purchase-fixtures';

afterEach(async () => {
    await cleanConversions();
    await retirePurchaseFixtures();
});
afterAll(closeServiceTestPool);

/** Something a test releases by hand. */
function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    return { open, opened };
}

/** Waits until a session of this database waits for a lock. */
const somebodyWaits = () =>
    expect
        .poll(
            async () => {
                const { rows } = await getServiceTestDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return (rows[0] as { n: number }).n;
            },
            { timeout: 10_000 }
        )
        .toBe(1);

describe('a paid add-on bought for an origin while the conversion is applied', () => {
    /** An owner who may buy, with an accepted merge, and the purchase for its origin. */
    async function buyer() {
        const shop = await purchaseFixture({ scopeType: 'LISTING' });
        shop.anchor(VerticalEnum.ACCOMMODATION);
        const world = await arrange({ kind: 'MERGE', ownerId: shop.ownerId });
        const inside = gate();
        const release = gate();
        const ports = {
            ...shop.ports,
            // As the API reads it: on another connection, and only what is committed.
            listing: async ({ listingId }: { listingId: string }) => {
                const [row] = await getServiceTestDb()
                    .select()
                    .from(accommodations)
                    .where(eq(accommodations.id, listingId));
                if (!row || row.deletedAt) {
                    throw Object.assign(new Error('missing'), { name: 'ListingNotFoundError' });
                }
                return {
                    ownerId: row.ownerId,
                    vertical: VerticalEnum.ACCOMMODATION,
                    acceptsFeature: true
                };
            }
        };
        const input = shop.input(crypto.randomUUID(), world.sourceId);
        return {
            world,
            inside,
            release,
            buy: () => purchaseAddon(input, ports),
            buySlowly: () =>
                purchaseAddon(input, {
                    ...ports,
                    addonEligibility: async () => {
                        inside.open();
                        await release.opened;
                        return { eligible: true };
                    }
                })
        };
    }

    it('the purchase goes first: the application waits for it and is refused', async () => {
        const { world, inside, release, buySlowly } = await buyer();
        const purchase = buySlowly();
        await inside.opened;
        const before = await world.read();
        const application = world.apply().then(
            () => 'applied',
            (error: { details?: { reason?: string } }) => error.details?.reason
        );
        try {
            await somebodyWaits();
        } finally {
            release.open();
        }
        expect((await purchase).outcome).toBe('CREATED');
        expect(await application).toBe('PAID_ADDON');
        expect(await world.read()).toEqual(before);
    });

    it('the application goes first: the purchase waits and finds no listing', async () => {
        const { world, inside, release, buy } = await buyer();
        const [check] = APPLY_CONVERSION_STEPS;
        const application = world.apply({
            steps: [
                {
                    name: 'check',
                    // The real check, with its locks, and then what a merge does to its origins.
                    run: async (ctx) => {
                        await expect(check!.run(ctx)).rejects.toMatchObject({
                            code: ServiceErrorCode.NOT_IMPLEMENTED
                        });
                        inside.open();
                        await release.opened;
                        await ctx.tx
                            .update(accommodations)
                            .set({ deletedAt: NOW })
                            .where(eq(accommodations.id, world.sourceId));
                    }
                }
            ]
        });
        await inside.opened;
        const purchase = buy();
        try {
            await somebodyWaits();
        } finally {
            release.open();
        }
        await application;
        expect(await purchase).toEqual({ outcome: 'REFUSED', reason: 'TARGET_NOT_FOUND' });
    });
});
