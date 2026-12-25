/**
 * HOS-3188: the AI search chat never suggests a destination the public cannot
 * see. HOS-3169 made every public destination read go through
 * `buildPublicDestinationCondition` (APPROVED + PUBLIC + ACTIVE + not deleted,
 * AND every ancestor too); the chat's own destination lookups predate it and
 * only checked `deletedAt` + `visibility` + `lifecycleState` on the row itself.
 *
 * The fixture keeps, next to the public anchor city:
 * - a public neighbour city (the control: proves the lookups do return rows);
 * - a city in moderation (`moderationState: PENDING`, otherwise public);
 * - a city that is public itself but hangs from a hidden (PRIVATE) department.
 * All four share the anchor's coordinates and carry the same attraction and
 * point of interest, so every lookup on the chat path would reach them.
 *
 * Lookups covered (every destination lookup the search chat runs):
 * - `DestinationModel.findNearby` (nearby expansion, "y en destinos cercanos");
 * - `resolveDestinationIdFromCity` / `destinationRowExists` (city name and
 *   model-emitted id resolution);
 * - `AttractionModel.findDestinationIdsBySlugs` (attraction constraint);
 * - `PointOfInterestModel.findDestinationIdsBySlugs` (POI constraint).
 *
 * Plus the other AI surface that hands destinations to a model: the Custom GPT
 * social public data (`SocialPublicDataService.getPublicData`, behind
 * `apps/api/src/routes/ai/social/public-data.ts`).
 */
import { randomUUID } from 'node:crypto';
import {
    AttractionModel,
    attractions,
    DestinationModel,
    destinations,
    getDb,
    PointOfInterestModel,
    pointsOfInterest,
    rDestinationAttraction,
    rDestinationPointOfInterest
} from '@repo/db';
import { SocialPublicDataService } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    destinationRowExists,
    resolveDestinationIdFromCity
} from '../../../src/routes/ai/protected/search-chat.destination';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

type DestinationInsert = typeof destinations.$inferInsert;

const PUBLIC_STATE = {
    moderationState: 'APPROVED',
    visibility: 'PUBLIC',
    lifecycleState: 'ACTIVE'
} as const satisfies Partial<DestinationInsert>;

interface Node {
    readonly id: string;
    readonly name: string;
    readonly path: string;
    readonly pathIds: string;
}

interface Fixture {
    /** Public city the nearby expansion starts from. */
    readonly anchor: Node;
    /** Public neighbour city (control). */
    readonly publicCity: Node;
    /** City in moderation, otherwise public. */
    readonly pendingCity: Node;
    /** Public city under a PRIVATE department. */
    readonly cityUnderHidden: Node;
    readonly attractionSlug: string;
    readonly poiSlug: string;
}

async function insertNode({
    slug,
    type,
    level,
    parent,
    state = {}
}: {
    readonly slug: string;
    readonly type: 'PROVINCE' | 'DEPARTMENT' | 'CITY';
    readonly level: number;
    readonly parent?: Node;
    readonly state?: Partial<DestinationInsert>;
}): Promise<Node> {
    const path = parent ? `${parent.path}/${slug}` : `/${slug}`;
    const pathIds = parent ? (parent.pathIds ? `${parent.pathIds}/${parent.id}` : parent.id) : '';
    const [row] = await getDb()
        .insert(destinations)
        .values({
            slug,
            name: slug,
            summary: 'Destination seeded for the HOS-3188 search chat test.',
            description: 'Destination seeded for the HOS-3188 search chat test.',
            location: {
                country: 'Argentina',
                state: 'ER',
                coordinates: { lat: '-32.48', long: '-58.23' }
            },
            ...PUBLIC_STATE,
            ...state,
            destinationType: type,
            parentDestinationId: parent?.id ?? null,
            path,
            pathIds,
            level
        })
        .returning({ id: destinations.id });
    if (!row) throw new Error(`seed returned no row for ${slug}`);
    return { id: row.id, name: slug, path, pathIds };
}

async function seedFixture(): Promise<Fixture> {
    const s = randomUUID().slice(0, 8);
    const province = await insertNode({ slug: `h3188-prov-${s}`, type: 'PROVINCE', level: 2 });
    const department = await insertNode({
        slug: `h3188-dept-${s}`,
        type: 'DEPARTMENT',
        level: 3,
        parent: province
    });
    const hiddenDepartment = await insertNode({
        slug: `h3188-dept-private-${s}`,
        type: 'DEPARTMENT',
        level: 3,
        parent: province,
        state: { visibility: 'PRIVATE' }
    });
    const city = (slug: string, parent: Node, state?: Partial<DestinationInsert>) =>
        insertNode({ slug, type: 'CITY', level: 4, parent, state });
    const anchor = await city(`h3188-anchor-${s}`, department);
    const publicCity = await city(`h3188-public-${s}`, department);
    const pendingCity = await city(`h3188-pending-${s}`, department, {
        moderationState: 'PENDING'
    });
    const cityUnderHidden = await city(`h3188-under-private-${s}`, hiddenDepartment);
    const linked = [anchor, publicCity, pendingCity, cityUnderHidden];

    const attractionSlug = `h3188-attraction-${s}`;
    const [attraction] = await getDb()
        .insert(attractions)
        .values({ name: attractionSlug, slug: attractionSlug })
        .returning({ id: attractions.id });
    if (!attraction) throw new Error('seed returned no attraction');
    await getDb()
        .insert(rDestinationAttraction)
        .values(linked.map((d) => ({ destinationId: d.id, attractionId: attraction.id })));

    const poiSlug = `h3188-poi-${s}`;
    const [poi] = await getDb()
        .insert(pointsOfInterest)
        .values({ slug: poiSlug, type: 'MUSEUM', lat: -32.48, long: -58.23 })
        .returning({ id: pointsOfInterest.id });
    if (!poi) throw new Error('seed returned no point of interest');
    await getDb()
        .insert(rDestinationPointOfInterest)
        .values(linked.map((d) => ({ destinationId: d.id, pointOfInterestId: poi.id })));

    return { anchor, publicCity, pendingCity, cityUnderHidden, attractionSlug, poiSlug };
}

describe('AI search chat destination lookups hide non-public destinations (HOS-3188)', () => {
    let fx: Fixture;

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        validateApiEnv();
    });

    beforeEach(async () => {
        fx = await seedFixture();
    });

    afterEach(async () => {
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    describe('DestinationModel.findNearby (nearby expansion)', () => {
        it('suggests the public neighbour (control)', async () => {
            const ids = (
                await new DestinationModel().findNearby({ destinationId: fx.anchor.id })
            ).map((d) => d.id);
            expect(ids).toContain(fx.publicCity.id);
        });

        it('never suggests a destination in moderation', async () => {
            const ids = (
                await new DestinationModel().findNearby({ destinationId: fx.anchor.id })
            ).map((d) => d.id);
            expect(ids).not.toContain(fx.pendingCity.id);
        });

        it('never suggests a city under a hidden department', async () => {
            const ids = (
                await new DestinationModel().findNearby({ destinationId: fx.anchor.id })
            ).map((d) => d.id);
            expect(ids).not.toContain(fx.cityUnderHidden.id);
        });

        it('applies the predicate on the fallback pass too', async () => {
            // Every fixture row sits on the anchor's coordinates (distance 0), so
            // only a negative radius empties the radius pass (`distance <= radius`)
            // and makes the N-nearest fallback answer.
            const ids = (
                await new DestinationModel().findNearby({
                    destinationId: fx.anchor.id,
                    radiusKm: -1
                })
            ).map((d) => d.id);
            expect(ids).toContain(fx.publicCity.id);
            expect(ids).not.toContain(fx.pendingCity.id);
            expect(ids).not.toContain(fx.cityUnderHidden.id);
        });
    });

    describe('city name and id resolution', () => {
        it('resolves the public city (control)', async () => {
            expect(await resolveDestinationIdFromCity(fx.publicCity.name)).toBe(fx.publicCity.id);
            expect(await destinationRowExists(fx.publicCity.id)).toBe(true);
        });

        it('never resolves a destination in moderation', async () => {
            expect(await resolveDestinationIdFromCity(fx.pendingCity.name)).toBeUndefined();
            expect(await destinationRowExists(fx.pendingCity.id)).toBe(false);
        });

        it('never resolves a city under a hidden department', async () => {
            expect(await resolveDestinationIdFromCity(fx.cityUnderHidden.name)).toBeUndefined();
            expect(await destinationRowExists(fx.cityUnderHidden.id)).toBe(false);
        });
    });

    describe('attraction and point-of-interest constraints', () => {
        it('constrain to the public cities only', async () => {
            const expected = [fx.anchor.id, fx.publicCity.id].sort();
            const byAttraction = await new AttractionModel().findDestinationIdsBySlugs([
                fx.attractionSlug
            ]);
            const byPoi = await new PointOfInterestModel().findDestinationIdsBySlugs([fx.poiSlug]);
            expect([...byAttraction].sort()).toEqual(expected);
            expect([...byPoi].sort()).toEqual(expected);
        });
    });

    describe('Custom GPT social public data (SocialPublicDataService.getPublicData)', () => {
        /** Destination ids the social public data returns for a name query. */
        const destinationIdsFor = async (query: string): Promise<string[]> => {
            const result = await new SocialPublicDataService().getPublicData({ query });
            expect(result.error).toBeUndefined();
            return (result.data?.items ?? [])
                .filter((item) => item.entityType === 'DESTINATION')
                .map((item) => item.id);
        };

        it('returns the public city (control)', async () => {
            expect(await destinationIdsFor(fx.publicCity.name)).toContain(fx.publicCity.id);
        });

        it('never returns a destination in moderation', async () => {
            expect(await destinationIdsFor(fx.pendingCity.name)).not.toContain(fx.pendingCity.id);
        });

        it('never returns a city under a hidden department', async () => {
            expect(await destinationIdsFor(fx.cityUnderHidden.name)).not.toContain(
                fx.cityUnderHidden.id
            );
        });
    });
});
