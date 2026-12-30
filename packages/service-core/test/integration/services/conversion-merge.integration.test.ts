/**
 * HOS-55 U13.11 — three cabins become one listing with everything they had (AC-18.5), their old
 * addresses lead to it in one hop (AC-18.6), and an error in any step changes nothing, against
 * PostgreSQL.
 */
import { EntitySlugHistoryModel, entitySlugHistory } from '@repo/db';
import { type ConversionPlan, RoleEnum, SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import {
    APPLY_CONVERSION_STEPS,
    CONVERSION_TABLE_MAP,
    type ConversionSnapshot
} from '../../../src/services/accommodation-conversion';
import { SlugRedirectService } from '../../../src/services/slug-redirect/slug-redirect.service';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { MERGE_STEPS, NOW, setListing } from './apply-conversion.helpers';
import {
    cleanRelated,
    mergeOf,
    readEverything,
    rowsOf,
    slugOf,
    threeCabins,
    trackRelated,
    urlOf
} from './conversion-related.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

let restoreIndexes: () => Promise<void>;
beforeAll(async () => {
    restoreIndexes = await suspendLegacyUnitUniques({ db: getServiceTestDb() });
});
afterEach(cleanRelated);
afterAll(async () => {
    await restoreIndexes();
    await closeServiceTestPool();
});

const { ACCOMMODATION } = SlugRedirectEntityTypeEnum;
const visitor = { id: crypto.randomUUID(), roles: [RoleEnum.GUEST], permissions: [] };

const countsOf = (all: Awaited<ReturnType<typeof readEverything>>) =>
    Object.fromEntries(Object.entries(all).map(([name, rows]) => [name, rows.length]));

describe('three cabins with everything a listing can have', () => {
    it('become one with three units, and each quantity is the one the map says', async () => {
        const merge = await threeCabins();
        const before = await readEverything(merge.ids);
        const target = countsOf(await readEverything([merge.targetId]));

        const applied = await merge.apply({ steps: MERGE_STEPS });

        expect(applied.status).toBe('APPLIED');
        const total = countsOf(before);
        const after = countsOf(await readEverything([merge.targetId]));
        // Moved: the ones of the three, less the repeated ones.
        expect(after).toEqual({
            ...target,
            'accommodation_unit_group.accommodation_id': 3,
            'accommodation_unit.accommodation_id': 3,
            'accommodation_media.accommodation_id': total['accommodation_media.accommodation_id'],
            'accommodation_calendar_export.accommodation_id': 3,
            'accommodation_calendar_sync.accommodation_id': 3,
            'accommodation_occupancy.accommodation_id': 3,
            'accommodation_reviews.accommodation_id': 3,
            'conversations.accommodation_id': 3,
            // Two people of their own, and the one who saved the three once.
            'user_bookmarks.entity_id': 4,
            'tourist_price_alerts.accommodation_id': 4,
            'posts.related_accommodation_id': 3,
            // One LISTING code: the other two keep their listing and open this one.
            'qr_codes.entity_id': 1,
            'accommodation_external_listings.accommodation_id': 2,
            'accommodation_external_reputation.accommodation_id': 2,
            'r_accommodation_feature.accommodation_id': 1,
            // The one it had, and two of each origin.
            'entity_slug_history.entity_id': 5
        });
        expect(total['accommodation_media.accommodation_id']).toBe(4);
        expect(applied.result).toMatchObject({
            favorites: 2,
            repeatedFavorites: 2,
            alerts: 2,
            repeatedAlerts: 2,
            qrCodes: 2,
            posts: 2,
            externalReputations: 1,
            retiredListings: 2,
            endedPromotions: 2,
            endedLocationExceptions: 2,
            endedLocationExceptionRequests: 2,
            revokedPreviewLinks: 2,
            closedFixRequests: 2
        });
    });

    it('keep the calendar, the days, the photos and the inquiry of each one in its own unit', async () => {
        const merge = await threeCabins();
        const plan = (await merge.read()).conversion.plan as unknown as ConversionPlan;
        const placeOf = new Map(
            plan.units.map(({ id, groupId, sourceListingId }) => [
                sourceListingId as string,
                { unitId: id, groupId }
            ])
        );
        expect(new Set([...placeOf.values()].map(({ groupId }) => groupId)).size).toBe(3);
        const before = await readEverything(merge.ids);

        await merge.apply({ steps: MERGE_STEPS });

        const after = await readEverything([merge.targetId]);
        /** What each row says of its place, and what the listing it was of should make it say. */
        const compare = (
            table: string,
            place: (row: Record<string, unknown>) => unknown,
            expected: (of: { unitId: string; groupId: string }) => unknown,
            rows = before[`${table}.accommodation_id`] ?? []
        ) => {
            expect(rows.length, table).toBeGreaterThan(2);
            const now = new Map(after[`${table}.accommodation_id`]?.map((row) => [row.id, row]));
            for (const { id, accommodation_id } of rows) {
                const of = placeOf.get(accommodation_id as string);
                expect(place(now.get(id) ?? {}), table).toEqual(of && expected(of));
            }
        };
        for (const table of [
            'accommodation_calendar_sync',
            'accommodation_calendar_export',
            'accommodation_occupancy'
        ]) {
            compare(
                table,
                (row) => row.unit_id,
                ({ unitId }) => unitId
            );
        }
        // The plan leaves the cover and what it chose for the whole place in the general gallery.
        const inGroup = new Set(
            plan.photos.flatMap((photo) => (photo.destination === 'GROUP' ? [photo.photoId] : []))
        );
        compare(
            'accommodation_media',
            (row) => row.unit_group_id,
            ({ groupId }) => groupId,
            before['accommodation_media.accommodation_id']?.filter(({ id }) =>
                inGroup.has(id as string)
            )
        );
        // An inquiry says its unit when it came from an origin. The one of the listing that stays
        // was about the whole place, and does not change.
        const unitsOf = new Map(
            after['conversations.accommodation_id']?.map((row) => [row.id, row.requested_units])
        );
        const inquiries = before['conversations.accommodation_id'] ?? [];
        expect(inquiries).toHaveLength(3);
        for (const { id, accommodation_id } of inquiries) {
            const of = placeOf.get(accommodation_id as string);
            expect(unitsOf.get(id)).toEqual(
                accommodation_id === merge.targetId
                    ? null
                    : [{ unitGroupId: of?.groupId, name: expect.any(String), count: 1 }]
            );
        }
    });

    it('leave in the origins no row of a table that moves, except the repeated ones', async () => {
        const merge = await threeCabins();

        await merge.apply({ steps: MERGE_STEPS });

        const left = countsOf(await readEverything(merge.sourceIds));
        const kept = CONVERSION_TABLE_MAP.filter(({ fate }) => fate === 'moves').flatMap(
            ({ table, columns }) =>
                columns.flatMap((column) => {
                    const count = left[`${table}.${column}`] ?? 0;
                    return count === 0 ? [] : [[table, count]];
                })
        );
        expect(Object.fromEntries(kept)).toEqual({
            // The platform the listing that stays has already.
            accommodation_external_listings: 1,
            accommodation_external_reputation: 1,
            // The same purpose: they open the listing that stays.
            qr_codes: 2,
            // They are copied, not moved: the origin keeps its own.
            r_accommodation_feature: 2,
            // Removed: that person has the one of the listing that stays.
            tourist_price_alerts: 2
        });
    });

    it('leaves the origins deleted, with their content and nothing open', async () => {
        const merge = await threeCabins();
        const before = await readEverything(merge.sourceIds);

        await merge.apply({ steps: MERGE_STEPS });

        const after = await readEverything(merge.sourceIds);
        const by = (rows: Record<string, unknown>[] | undefined) =>
            new Map((rows ?? []).map((row) => [row.id as string, row]));
        const old = by(before.accommodations);
        for (const listing of after.accommodations ?? []) {
            expect(listing).toEqual({
                ...old.get(listing.id as string),
                slug: `merged-${listing.id}`,
                deleted_at: expect.any(String),
                deleted_by_id: merge.admin.id,
                updated_by_id: merge.admin.id,
                updated_at: expect.any(String),
                location_exception_at: null,
                location_exception_by: null,
                location_exception_reason: null,
                location_exception_key: null,
                // Its review passed to the listing that stays.
                reviews_count: 0,
                average_rating: 0,
                rating: expect.any(Object)
            });
            expect(new Date(listing.deleted_at as string)).toEqual(NOW);
        }
        const all = (table: string, column = 'entity_id') => after[`${table}.${column}`] ?? [];
        expect(all('user_bookmarks')).toEqual([]);
        expect(all('owner_promotions').map((row) => row.lifecycle_state)).toEqual([
            'ARCHIVED',
            'ARCHIVED'
        ]);
        expect(all('listing_preview_link').every((row) => row.revoked_at !== null)).toBe(true);
        expect(all('fix_request').map((row) => row.closed_by_id)).toEqual([
            merge.admin.id,
            merge.admin.id
        ]);
        expect(all('location_exception_request').map((row) => row.status)).toEqual([
            'SUPERSEDED',
            'SUPERSEDED'
        ]);
        expect(
            all('location_exception_event')
                .map((row) => row.action)
                .sort()
        ).toEqual(['REQUESTED', 'REQUESTED', 'REVOKED', 'REVOKED', 'SUPERSEDED', 'SUPERSEDED']);
        expect(all('domain_event').map((row) => row.event_type)).toEqual([
            'listing.fix_request_closed',
            'listing.fix_request_closed'
        ]);
        // Statistics are not added up.
        expect(all('entity_views')).toEqual(before['entity_views.entity_id']);
        // The person who had an alert on the three keeps the one of the listing that stays.
        const repeated = all('tourist_price_alerts', 'accommodation_id');
        expect(repeated.map((row) => row.user_id)).toEqual([merge.everybody, merge.everybody]);
        expect(repeated.every((row) => row.deleted_at !== null)).toBe(true);
    });

    it('touches nothing of the listing that stays that was open or was its own', async () => {
        const merge = await threeCabins();
        const before = await readEverything([merge.targetId]);

        await merge.apply({ steps: MERGE_STEPS });

        const after = await readEverything([merge.targetId]);
        for (const name of [
            'owner_promotions.entity_id',
            'listing_preview_link.entity_id',
            'fix_request.entity_id',
            'location_exception_request.entity_id',
            'location_exception_event.entity_id',
            'entity_views.entity_id',
            'qr_codes.entity_id'
        ]) {
            expect(after[name], name).toEqual(before[name]);
            expect(after[name], name).toHaveLength(1);
        }
        expect(after.accommodations?.[0]).toMatchObject({
            slug: slugOf(merge.targetId),
            deleted_at: null,
            location_exception_key: `key-${merge.targetId}`
        });
    });

    it('stores what is moved, ended and lost, before it changes', async () => {
        const merge = await threeCabins();
        const [first, second] = merge.sourceIds as [string, string];

        const { snapshot: stored } = await merge.apply({ steps: MERGE_STEPS });

        const snapshot = stored as unknown as ConversionSnapshot;
        // The feature the plan did not add: in the listing it was of, and named on its own.
        expect(snapshot.lostFeatures).toEqual([{ listingId: first, featureId: merge.lost }]);
        expect(
            snapshot.listings.find(({ id }) => id === first)?.featureIds as string[]
        ).toHaveLength(2);
        expect((await rowsOf('r_accommodation_feature', first)).length).toBe(2);
        const { related } = snapshot.moved;
        expect(related?.favorites).toHaveLength(2);
        expect(related?.repeatedFavorites.map(({ listingId }) => listingId)).toEqual([
            first,
            second
        ]);
        expect(related?.alerts.map((row) => row.basePriceSnapshot)).toEqual([77_700, 77_700]);
        expect(related?.qrCodes).toEqual(
            [first, second].map((listingId) => ({
                id: expect.any(String),
                listingId,
                targetUrl: urlOf(slugOf(listingId)),
                newTargetUrl: urlOf(slugOf(merge.targetId)),
                keepsListing: true
            }))
        );
        expect(related?.reputations).toHaveLength(1);
        expect(related?.keptReputations).toHaveLength(1);
        expect(snapshot.ended?.promotions).toHaveLength(2);
        expect(snapshot.ended?.locationExceptions).toContainEqual({
            listingId: first,
            grantedById: merge.ownerId,
            grantedAt: NOW.toISOString(),
            reason: 'Son dos cabañas',
            locationKey: `key-${first}`
        });
        expect(snapshot.ended?.retiredSlugs).toContainEqual({
            listingId: second,
            slug: `old-${second.slice(0, 8)}`
        });
    });

    it.each(
        MERGE_STEPS.map(({ name }) => name)
    )('are left exactly as they were by an error after the step %s', async (failing) => {
        const merge = await threeCabins();
        const before = await readEverything(merge.ids);
        const conversion = await merge.read();

        await expect(
            merge.apply({
                steps: MERGE_STEPS.map((step) =>
                    step.name === failing
                        ? {
                              name: step.name,
                              run: async (ctx) => {
                                  await step.run(ctx);
                                  throw new Error(`Injected in ${failing}`);
                              }
                          }
                        : step
                )
            })
        ).rejects.toThrow(`Injected in ${failing}`);

        expect(await readEverything(merge.ids)).toEqual(before);
        expect(await merge.read()).toEqual(conversion);
    });

    it('are still refused outside the tests', async () => {
        const merge = await threeCabins();
        const before = await readEverything(merge.ids);

        await expect(merge.apply({ steps: APPLY_CONVERSION_STEPS })).rejects.toMatchObject({
            code: 'NOT_IMPLEMENTED'
        });
        expect(await readEverything(merge.ids)).toEqual(before);
    });
});

describe('the old addresses', () => {
    const history = new EntitySlugHistoryModel();
    const leadsTo = (oldSlug: string) =>
        history.findEntityIdByOldSlug({ entityType: ACCOMMODATION, oldSlug });

    it('of A, that led to B, and of B lead in one hop to C when B is joined to C', async () => {
        const a = `a-${crypto.randomUUID().slice(0, 8)}`;
        const other = crypto.randomUUID();
        const merge = await mergeOf(async ([, origin]) => {
            await getServiceTestDb()
                .insert(entitySlugHistory)
                .values([
                    { entityType: ACCOMMODATION, entityId: origin as string, oldSlug: a },
                    // The same id of another kind of thing is not of the listing.
                    { entityType: SlugRedirectEntityTypeEnum.POST, entityId: origin, oldSlug: a },
                    { entityType: ACCOMMODATION, entityId: other, oldSlug: `z-${a}` }
                ] as never);
        });
        trackRelated([other]);
        const b = slugOf(merge.sourceId);

        await merge.apply({ steps: MERGE_STEPS });
        await setListing(merge.targetId, { publicationStatus: 'PUBLISHED' });

        const redirects = new SlugRedirectService({ logger: createLoggerMock() });
        for (const slug of [a, b]) {
            expect(await leadsTo(slug)).toBe(merge.targetId);
            const { data } = await redirects.resolve({
                actor: visitor,
                entityType: ACCOMMODATION,
                slug
            });
            expect(data).toEqual({
                currentSlug: slugOf(merge.targetId),
                entityId: merge.targetId
            });
        }
        expect(await leadsTo(`z-${a}`)).toBe(other);
        expect(
            await history.findEntityIdByOldSlug({
                entityType: SlugRedirectEntityTypeEnum.POST,
                oldSlug: a
            })
        ).toBe(merge.sourceId);
    });

    it('free the slug, and the internal one of the origin opens nothing', async () => {
        const merge = await mergeOf(async () => undefined);

        await merge.apply({ steps: MERGE_STEPS });

        const { data } = await new SlugRedirectService({ logger: createLoggerMock() }).resolve({
            actor: visitor,
            entityType: ACCOMMODATION,
            slug: `merged-${merge.sourceId}`
        });
        expect(data).toBeNull();
        expect(await leadsTo(`merged-${merge.sourceId}`)).toBeNull();
    });
});
