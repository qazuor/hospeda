/**
 * Applying a conversion over the real route when something else happens (HOS-4054): two requests at
 * once, a race with another write, and what fails once it is committed.
 */
import {
    accommodationCalendarSync,
    accommodationConversions,
    accommodations,
    accommodationUnits,
    auditLogEntries,
    CALENDAR_FEED_DIGEST_UNIQUE,
    eq,
    getDb,
    sql
} from '@repo/db';
import {
    OccupancySourceEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum
} from '@repo/schemas';
import {
    _resetRevalidationService,
    APPLY_CONVERSION_STEPS,
    type ApplyConversionStep,
    initializeRevalidationService
} from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return { failAuditResult: false, failPorts: false };
});
vi.mock('../../../src/middlewares/admin-mutation-audit.store', async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import('../../../src/middlewares/admin-mutation-audit.store')
        >();
    return {
        ...actual,
        recordAdminMutation: async (record: Parameters<typeof actual.recordAdminMutation>[0]) => {
            // Only the row written after the change.
            if (doubles.failAuditResult && record.intentId) throw new Error('The register is down');
            return actual.recordAdminMutation(record);
        }
    };
});
vi.mock('../../../src/utils/listing-publication/ports', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('../../../src/utils/listing-publication/ports')>();
    return {
        ...actual,
        getListingPublicationPorts: (
            ...args: Parameters<typeof actual.getListingPublicationPorts>
        ) => {
            const ports = actual.getListingPublicationPorts(...args);
            const revalidate: typeof ports.afterCommit.revalidate = async (input) => {
                if (doubles.failPorts) throw new Error('The cache is down');
                return ports.afterCommit.revalidate(input);
            };
            return { ...ports, afterCommit: { ...ports.afterCommit, revalidate } };
        }
    };
});

import { initApp } from '../../../src/app';
import { applyConversionFromRoute } from '../../../src/services/accommodation-conversion/apply-conversion';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    acceptedConversion,
    commonListing,
    everything,
    listingRow,
    NOW,
    ownerWithUnits,
    unitsOf
} from './apply-conversion.helpers';
import { atOneAddress, callAdmin } from './conversion-routes.helpers';
import { ensureAccommodationCatalog } from './publication-routes.helpers';
import { countWaiting } from './unit-visibility.helpers';

const { PUBLISHED } = PublicationStatusEnum;
let app: ReturnType<typeof initApp>;
const purged = vi.fn();

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    doubles.failAuditResult = false;
    doubles.failPorts = false;
    purged.mockReset();
    _resetRevalidationService();
    const service = initializeRevalidationService({
        nodeEnv: 'test',
        siteUrl: 'http://localhost:4321'
    });
    vi.spyOn(service, 'scheduleRevalidation').mockImplementation(purged);
});
// The rows are committed, and the database is shared with the other suites of the worker.
afterEach(async () => {
    _resetRevalidationService();
    await testDb.clean();
});
afterAll(async () => testDb.teardown());

/** An accepted conversion, of a listing alone or of two that are joined. */
async function world(origins = 0) {
    const ownerId = await ownerWithUnits(3);
    const targetId = await commonListing(ownerId, PUBLISHED);
    const sourceIds: string[] = [];
    for (let index = 0; index < origins; index++) {
        sourceIds.push(await commonListing(ownerId, PUBLISHED));
    }
    if (origins > 0) await atOneAddress(ownerId);
    const conversion = await acceptedConversion(ownerId, targetId, {}, sourceIds);
    return { ...conversion, ownerId, targetId, sourceIds };
}
type World = Awaited<ReturnType<typeof world>>;

const apply = ({ adminId, conversionId }: World) =>
    callAdmin(app, adminId, 'POST', `/${conversionId}/apply`);
const statusOf = async ({ conversionId }: World) =>
    (
        await getDb()
            .select()
            .from(accommodationConversions)
            .where(eq(accommodationConversions.id, conversionId))
    )[0]?.status;

/** The production steps. The last one fails in the first `times` attempts, after it ran. */
function failing(
    times: number,
    fail: (ctx: Parameters<ApplyConversionStep['run']>[0]) => Promise<unknown>
) {
    const attempts = { count: 0 };
    const last = APPLY_CONVERSION_STEPS.length - 1;
    const steps = APPLY_CONVERSION_STEPS.map(
        (step, index): ApplyConversionStep =>
            index === last
                ? {
                      name: step.name,
                      run: async (ctx) => {
                          await step.run(ctx);
                          attempts.count += 1;
                          if (attempts.count <= times) await fail(ctx);
                      }
                  }
                : step
    );
    return { attempts, steps };
}
const applyWith = ({ adminId, conversionId }: World, steps: readonly ApplyConversionStep[]) =>
    applyConversionFromRoute({
        actor: {
            id: adminId,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ACCOMMODATION_CONVERT]
        },
        conversionId,
        steps
    });

describe('two requests at once', () => {
    it('apply it once: the other one is told so', async () => {
        const conversion = await world();
        let answers: Promise<Awaited<ReturnType<typeof apply>>[]> | undefined;
        await getDb().transaction(async (tx) => {
            await tx
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, conversion.targetId))
                .for('update');
            answers = Promise.all([apply(conversion), apply(conversion)]);
            await expect.poll(countWaiting, { timeout: 10_000 }).toBe(2);
        });

        const settled = (await answers) ?? [];
        expect(settled.map(({ status }) => status).sort()).toEqual([200, 409]);
        expect(settled.find(({ status }) => status === 409)?.error).toMatchObject({
            code: 'CONVERSION_ALREADY_APPLIED'
        });
        expect(await unitsOf(conversion.targetId)).toHaveLength(1);
    });
});

describe('a race with another write', () => {
    it('is tried again after a deadlock of the database', async () => {
        const conversion = await world();
        let answer: ReturnType<typeof apply> | undefined;
        await getDb().transaction(async (tx) => {
            // This side never breaks the deadlock: the application is the one that is cut.
            await tx.execute(sql`SET LOCAL deadlock_timeout = '60s'`);
            await tx
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, conversion.targetId))
                .for('update');
            answer = apply(conversion);
            await expect.poll(countWaiting, { timeout: 10_000 }).toBe(1);
            // The application holds the conversion and waits for the listing.
            await tx
                .select()
                .from(accommodationConversions)
                .where(eq(accommodationConversions.id, conversion.conversionId))
                .for('update');
        });

        expect(await answer).toMatchObject({ status: 200, data: { status: 'APPLIED' } });
        expect(await unitsOf(conversion.targetId)).toHaveLength(1);
        const { rows } = await getDb().execute<{ n: number }>(
            sql`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`
        );
        expect(rows[0]?.n).toBeGreaterThan(0);
    });

    it('is tried again, from the start, after the index of the calendars refuses one', async () => {
        const conversion = await world();
        const { attempts, steps } = failing(1, async ({ tx }) => {
            const calendar = {
                accommodationId: conversion.targetId,
                unitId: conversion.unitId,
                externalCalendarId: 'calendar',
                feedDigest: 'e'.repeat(64),
                accessTokenCiphertext: 'x',
                accessTokenIv: 'iv',
                accessTokenAuthTag: 'tag',
                createdById: conversion.ownerId
            };
            await tx.insert(accommodationCalendarSync).values([
                { ...calendar, provider: OccupancySourceEnum.AIRBNB },
                { ...calendar, provider: OccupancySourceEnum.BOOKING }
            ]);
        });

        expect(await applyWith(conversion, steps)).toMatchObject({ status: 'APPLIED' });

        expect(attempts.count).toBe(2);
        // Nothing of the first attempt is left.
        expect(await unitsOf(conversion.targetId)).toHaveLength(1);
        expect(await getDb().select().from(accommodationCalendarSync)).toEqual([]);
    });

    it('is not tried again after another index refuses a row', async () => {
        const conversion = await world();
        const before = await everything();
        const { attempts, steps } = failing(1, async ({ tx }) => {
            const [unit] = await tx
                .select()
                .from(accommodationUnits)
                .where(eq(accommodationUnits.accommodationId, conversion.targetId));
            await tx.insert(accommodationUnits).values(unit as never);
        });

        await expect(applyWith(conversion, steps)).rejects.toMatchObject({
            cause: { code: '23505' }
        });

        expect(attempts.count).toBe(1);
        expect(await everything()).toEqual(before);
    });

    it('asks to repeat it when every attempt lost, and changes nothing', async () => {
        const conversion = await world();
        const before = await everything();
        const { attempts, steps } = failing(9, () =>
            Promise.reject(
                Object.assign(new Error('Failed query'), {
                    cause: Object.assign(new Error('deadlock detected'), { code: '40P01' })
                })
            )
        );

        await expect(applyWith(conversion, steps)).rejects.toMatchObject({
            code: 'SERVICE_UNAVAILABLE',
            reason: 'CONVERSION_APPLY_BUSY'
        });

        expect(attempts.count).toBe(3);
        expect(await everything()).toEqual(before);
        expect(purged).not.toHaveBeenCalled();
        // It can be repeated.
        expect((await apply(conversion)).status).toBe(200);
    });

    it('names the index of the calendars as the database does', async () => {
        const { rows } = await getDb().execute(
            sql`SELECT 1 FROM pg_indexes WHERE indexname = ${CALENDAR_FEED_DIGEST_UNIQUE}`
        );
        expect(rows).toHaveLength(1);
    });
});

describe('after the commit', () => {
    it('refreshes the page of every listing, the joined ones by the address they had', async () => {
        const conversion = await world(2);
        const before = await Promise.all(
            [conversion.targetId, ...conversion.sourceIds].map(listingRow)
        );

        expect((await apply(conversion)).status).toBe(200);

        const pages = purged.mock.calls
            .map(([event]) => event as { entityType: string; id: string; slug: string })
            .map(({ entityType, id, slug }) => ({ entityType, id, slug }));
        for (const { id, slug } of before) {
            expect(pages).toContainEqual({ entityType: 'accommodation', id, slug });
        }
        // Never by the address nobody ever visited.
        expect(pages.some(({ slug }) => slug.startsWith('merged-'))).toBe(false);
    });

    it.each([
        ['the refresh of the page', () => (doubles.failPorts = true)],
        [
            'the queue of the refreshes',
            () =>
                purged.mockImplementation(() => {
                    throw new Error('The queue is down');
                })
        ],
        ['the register of the change', () => (doubles.failAuditResult = true)]
    ])('a failure of %s changes neither the answer nor the conversion', async (_name, breakIt) => {
        const conversion = await world(1);
        breakIt();

        expect(await apply(conversion)).toMatchObject({
            status: 200,
            data: { status: 'APPLIED' }
        });

        expect(await statusOf(conversion)).toBe('APPLIED');
        expect(await unitsOf(conversion.targetId)).toHaveLength(2);
        // What was going to be done is registered before it runs.
        const rows = await getDb()
            .select()
            .from(auditLogEntries)
            .where(eq(auditLogEntries.targetId, conversion.conversionId));
        expect(rows).toHaveLength(doubles.failAuditResult ? 1 : 2);
    });

    it('still refreshes the joined listings when the page of the main one fails', async () => {
        const conversion = await world(1);
        doubles.failPorts = true;
        await apply(conversion);
        expect(purged.mock.calls.map(([event]) => (event as { id: string }).id)).toEqual(
            conversion.sourceIds
        );
    });
});
