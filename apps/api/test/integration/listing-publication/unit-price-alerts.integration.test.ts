/**
 * Price alerts of a complex when what moves its "From" is publishing or hiding (HOS-4120): the
 * owner's routes and the recalculation of coverage, over a real database, and then the evaluator.
 * Nothing here is a price the owner lowered, so nothing is notified. Only the refresh of the page
 * is replaced.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb,
    touristPriceAlerts
} from '@repo/db';
import { LimitKeyEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { PriceDropEvaluatorService } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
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
            return {
                ...ports,
                afterCommit: { ...ports.afterCommit, revalidate: async () => undefined }
            };
        }
    };
});

import { recalculateCoverage } from '../../../../../packages/verticals/src/publication/coverage-recalculation';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner, ensureAccommodationCatalog } from './publication-routes.helpers';
import { ownerWithPlan, seedUnits } from './unit-publication.helpers';
import { callAs, unitOwner } from './unit-visibility.helpers';

const app = initApp();
const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
/** The group of `seedUnits` costs 1 000 pesos; the second one, 500. */
const DEAR = 100_000;
const CHEAP = 50_000;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
});
afterAll(async () => testDb.teardown());

/** A second, cheaper and complete group with one unit. */
async function cheaperUnit(listingId: string, status: 'DRAFT' | 'PUBLISHED'): Promise<string> {
    const db = getDb();
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({
            accommodationId: listingId,
            name: 'Para 2',
            priceMinor: CHEAP,
            capacity: 2,
            bedrooms: 1,
            bathrooms: 1,
            sortOrder: 1
        })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('Group insert failed');
    await db.insert(accommodationMedia).values({
        accommodationId: listingId,
        unitGroupId: group.id,
        url: 'https://example.test/cheap.jpg',
        moderationState: 'APPROVED',
        state: 'visible',
        sortOrder: 1
    });
    const [unit] = await db
        .insert(accommodationUnits)
        .values({
            accommodationId: listingId,
            unitGroupId: group.id,
            name: 'Barata',
            status,
            sortOrder: 9,
            // Newer than the units of `seedUnits`: a lower cap stores this one first.
            ...(status === 'PUBLISHED' ? { firstPublishedAt: new Date('2026-06-01') } : {})
        })
        .returning({ id: accommodationUnits.id });
    if (!unit) throw new Error('Unit insert failed');
    return unit.id;
}

/** An alert of a new tourist on the listing, taken when its "From" was `base`. */
async function addAlert(listingId: string, base: number): Promise<string> {
    const { id: userId } = await createOwner();
    const [alert] = await getDb()
        .insert(touristPriceAlerts)
        .values({
            userId,
            accommodationId: listingId,
            basePriceSnapshot: base,
            targetPercentDrop: 10
        })
        .returning({ id: touristPriceAlerts.id });
    if (!alert) throw new Error('Alert insert failed');
    return alert.id;
}

/** The base of the alert in centavos, the "From" of the listing and what the cron would notify. */
async function read(alertId: string, listingId: string) {
    const [alert] = await getDb()
        .select()
        .from(touristPriceAlerts)
        .where(eq(touristPriceAlerts.id, alertId));
    const [listing] = await getDb()
        .select({ price: accommodations.price, status: accommodations.publicationStatus })
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    const matches = await new PriceDropEvaluatorService({
        globalDefaultThresholdPercent: 5
    }).evaluatePriceDrops({ since: new Date(0) });
    return {
        base: alert?.basePriceSnapshot,
        from: listing?.price?.price,
        status: listing?.status,
        notified: [...matches.values()].flat().length
    };
}

const recalculate = (userId: string) =>
    recalculateCoverage({
        ...getListingPublicationPorts(),
        userId,
        vertical: VerticalEnum.ACCOMMODATION,
        correlationId: randomUUID()
    });

describe('publishing and hiding (AC-21.2)', () => {
    it('publishing a cheaper group and hiding it move the base without notifying', async () => {
        const ownerId = await unitOwner();
        const { listingId } = await seedUnits({ ownerId, published: 1, complete: true });
        const cheap = await cheaperUnit(listingId, 'DRAFT');
        const alert = await addAlert(listingId, DEAR);
        const visibility = (body: { publish: string[]; hide: string[] }) =>
            callAs(app, { id: ownerId }, 'POST', `${listingId}/units/visibility`, body);

        expect((await visibility({ publish: [cheap], hide: [] })).status).toBe(200);
        expect(await read(alert, listingId)).toEqual({
            base: CHEAP,
            from: 500,
            status: PUBLISHED,
            notified: 0
        });

        expect((await visibility({ publish: [], hide: [cheap] })).status).toBe(200);
        expect(await read(alert, listingId)).toEqual({
            base: DEAR,
            from: 1_000,
            status: PUBLISHED,
            notified: 0
        });
    });

    it('publishing the listing with only the dearer group moves the base', async () => {
        const ownerId = await unitOwner();
        const { listingId, drafts } = await seedUnits({
            ownerId,
            drafts: 1,
            status: DRAFT,
            complete: true
        });
        await cheaperUnit(listingId, 'DRAFT');
        const alert = await addAlert(listingId, CHEAP);

        const answer = await callAs(app, { id: ownerId }, 'POST', `${listingId}/publish`, {
            unitIds: drafts
        });

        expect(answer.status).toBe(201);
        expect(await read(alert, listingId)).toEqual({
            base: DEAR,
            from: 1_000,
            status: PUBLISHED,
            notified: 0
        });
    });
});

describe('the recalculation of coverage', () => {
    it('storing units for a lower cap moves the base without notifying', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 1 });
        const { listingId } = await seedUnits({ ownerId, published: 1 });
        await cheaperUnit(listingId, 'PUBLISHED');
        const alert = await addAlert(listingId, CHEAP);

        await recalculate(ownerId);

        expect(await read(alert, listingId)).toEqual({
            base: DEAR,
            from: 1_000,
            status: PUBLISHED,
            notified: 0
        });
    });

    it('hiding the listing for billing moves the base to what it then shows', async () => {
        // No plan at all: the owner lost the coverage.
        const { id: ownerId } = await createOwner();
        const { listingId } = await seedUnits({ ownerId, published: 1 });
        await cheaperUnit(listingId, 'DRAFT');
        const alert = await addAlert(listingId, DEAR);

        await recalculate(ownerId);

        expect(await read(alert, listingId)).toEqual({
            base: CHEAP,
            from: 500,
            status: UNPUBLISHED_BY_BILLING,
            notified: 0
        });
    });
});
