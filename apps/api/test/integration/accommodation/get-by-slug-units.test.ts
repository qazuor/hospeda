/**
 * HOS-55 U9.1: the public detail of a complex or hotel, through the real route and database: which
 * units count, the closed list of fields, whose photos are shown and how many, the same body for
 * everybody, the number of queries, and the preview of a listing that is not published.
 */
import { accommodations, eq, getDb, listingPreviewLinks } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const plan = vi.hoisted(() => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return { limits: {} as Record<string, number>, fails: false };
});
/** The real listing facts, with an owner whose plan grants exactly `plan.limits`. */
vi.mock('../../../src/utils/listing-access/ports', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/listing-access/ports')>();
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    const effectiveSet = async ({ userId, vertical }: { userId: string; vertical: never }) => {
        if (plan.fails) throw new Error('plan read failed');
        return rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: Object.entries(plan.limits).map(([key, value]) => ({
                key,
                value,
                strategy: 'SUM' as const
            }))
        });
    };
    return {
        ...actual,
        getListingAccessPorts: () => ({
            ...actual.getListingAccessPorts(),
            effectiveSet,
            preTrialEffectiveSet: effectiveSet
        })
    };
});

import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { issueListingPreviewLink } from '../../../src/services/listing-preview/listing-preview.service';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    addArea,
    addGroup,
    addGroupAmenity,
    addPhoto,
    addUnits,
    COMMON_LISTING_KEYS,
    NO_UNITS,
    PUBLIC_AMENITY_KEYS,
    PUBLIC_AREA_KEYS,
    PUBLIC_GROUP_KEYS,
    PUBLIC_PHOTO_KEYS,
    UNIT_NAME_MARK as SECRET,
    seedComplex,
    seedSmallComplex,
    urlOf
} from '../helpers/public-units';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';
import { actorHeaders } from '../listing-publication/publication-routes.helpers';

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };
const NAME_I18N = { es: 'Cabaña', en: 'Cabin', pt: 'Cabana' };
const TEXT_I18N = { es: 'Con vista', en: 'With a view', pt: 'Com vista' };

type Json = Record<string, unknown>;
interface Detail extends Json {
    readonly unitCount: number;
    readonly unitGroups: (Json & { photos: Json[]; amenities: Json[]; operativeCount: number })[];
    readonly commonAreas: (Json & { photos: Json[] })[];
    readonly media?: { featuredImage?: Json; gallery?: Json[] };
}

let app: ReturnType<typeof initApp>;
let common: SeededPublicAccommodation;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    clearCache();
    plan.limits = { max_photos_per_unit: 5, max_photos_per_accommodation: 10 };
    plan.fails = false;
    common = await seedPublicAccommodation({ name: 'Common listing' });
});
afterEach(async () => {
    vi.restoreAllMocks();
    await getDb().delete(listingPreviewLinks);
    await testDb.clean();
});
afterAll(async () => {
    vi.unstubAllEnvs();
    await testDb.teardown();
});

async function read(slug: string, headers: Record<string, string> = HEADERS) {
    clearCache();
    const res = await app.request(`/api/v1/public/accommodations/slug/${slug}`, { headers });
    const text = await res.text();
    const data = (JSON.parse(text) as { data?: Detail }).data as Detail;
    return { status: res.status, headers: res.headers, text, data };
}

const urls = (photos: readonly Json[] | undefined) => (photos ?? []).map(({ url }) => url);

/** Runs one detail request and returns the text of every statement it sends. */
async function statementsOf(slug: string): Promise<string[]> {
    const spy = vi.spyOn(Client.prototype, 'query');
    const { status } = await read(slug);
    const statements = spy.mock.calls.map(([query]) => {
        const text = (query as { text?: string } | string | undefined) ?? '';
        return typeof text === 'string' ? text : (text.text ?? '');
    });
    spy.mockRestore();
    expect(status).toBe(200);
    return statements;
}

describe('GET /public/accommodations/slug/:slug with units (HOS-55)', () => {
    describe('which units and groups are shown', () => {
        it('AC-8.2: a group of 6 with one out of service says 5', async () => {
            const { id, slug } = await seedComplex(common);
            const groupId = await addGroup(id);
            await addUnits(id, groupId, 5);
            await addUnits(id, groupId, 1, { outOfService: true });

            const { data } = await read(slug);

            expect(data).toMatchObject({ family: 'COMPLEX', unitNoun: 'CABIN', unitCount: 5 });
            expect(data.unitGroups.map(({ operativeCount }) => operativeCount)).toEqual([5]);
        });

        it.each([
            ['draft', { status: 'DRAFT' as const }],
            ['stored', { status: 'STORED' as const, storedAt: new Date() }],
            ['out of service', { outOfService: true }],
            ['deleted', { deletedAt: new Date() }]
        ])('AC-8.3: a unit that is %s does not count, nor does its group appear', async (_name, unit) => {
            const { id, slug } = await seedComplex(common);
            const open = await addGroup(id, { name: 'Abierto' });
            await addUnits(id, open, 2);
            await addUnits(id, open, 1, unit);
            const idle = await addGroup(id, { name: `${SECRET} group`, sortOrder: -1 });
            await addUnits(id, idle, 1, unit);

            const { data, text } = await read(slug);

            expect(data.unitCount).toBe(2);
            expect(data.unitGroups.map((group) => [group.id, group.operativeCount])).toEqual([
                [open, 2]
            ]);
            expect(text).not.toContain(SECRET);
        });

        it('leaves out a deleted group and a deleted area, and keeps the order of the owner', async () => {
            const { id, slug } = await seedComplex(common);
            const second = await addGroup(id, { sortOrder: 2 });
            const first = await addGroup(id, { sortOrder: 1 });
            const gone = await addGroup(id, { name: SECRET, deletedAt: new Date() });
            for (const groupId of [second, first, gone]) await addUnits(id, groupId, 1);
            const lastArea = await addArea(id, { sortOrder: 2 });
            const firstArea = await addArea(id, { sortOrder: 1, kind: 'BARBECUE' });
            await addArea(id, { name: SECRET, deletedAt: new Date() });

            const { data, text } = await read(slug);

            expect(data.unitGroups.map((group) => group.id)).toEqual([first, second]);
            expect(data.commonAreas.map((area) => area.id)).toEqual([firstArea, lastArea]);
            expect(data.unitCount).toBe(2);
            expect(text).not.toContain(SECRET);
        });
    });

    describe('what a group and an area say', () => {
        it('AC-3.10: carries every public fact of a group, the shared bathroom included', async () => {
            const { id, slug } = await seedComplex(common);
            const groupId = await addGroup(id, {
                nameI18n: NAME_I18N,
                description: 'Con vista',
                descriptionI18n: TEXT_I18N,
                saleMode: 'BED',
                currency: 'USD',
                capacity: 8,
                bedrooms: 1,
                bathrooms: 0,
                bathroomKind: 'SHARED',
                beds: [{ kind: 'BUNK', count: 4 }],
                areaM2: 30
            });
            await addUnits(id, groupId, 1);
            const amenity = await addGroupAmenity(groupId);

            const { data } = await read(slug);

            expect(data.unitGroups).toStrictEqual([
                {
                    id: groupId,
                    name: 'Cabaña',
                    nameI18n: NAME_I18N,
                    description: 'Con vista',
                    descriptionI18n: TEXT_I18N,
                    saleMode: 'BED',
                    price: 50_000.5,
                    currency: 'USD',
                    capacity: 8,
                    bedrooms: 1,
                    bathrooms: 0,
                    bathroomKind: 'SHARED',
                    beds: [{ kind: 'BUNK', count: 4 }],
                    areaM2: 30,
                    operativeCount: 1,
                    amenities: [{ amenityId: amenity.id, slug: amenity.slug, icon: 'Fan' }],
                    photos: []
                }
            ]);
        });

        it('shows an area once with its texts, schedule and cost, and does not count it', async () => {
            const { id, slug } = await seedSmallComplex(common);
            const areaId = await addArea(id, {
                nameI18n: NAME_I18N,
                description: 'Climatizada',
                descriptionI18n: TEXT_I18N,
                schedule: 'de 9 a 21',
                isPaidExtra: true
            });

            const { data } = await read(slug);

            expect(data.unitCount).toBe(1);
            expect(data.commonAreas).toStrictEqual([
                {
                    id: areaId,
                    kind: 'POOL',
                    name: 'Pileta',
                    nameI18n: NAME_I18N,
                    description: 'Climatizada',
                    descriptionI18n: TEXT_I18N,
                    schedule: 'de 9 a 21',
                    isPaidExtra: true,
                    photos: []
                }
            ]);
        });

        it('AC-8.4: the lists of keys are closed and nothing internal leaves', async () => {
            const { id, slug, groupId, unitId } = await seedSmallComplex(common);
            const areaId = await addArea(id);
            const internal = { publicId: `${SECRET}/id`, rejectionReason: SECRET };
            await addPhoto(id, 'group', { unitGroupId: groupId, ...internal });
            await addPhoto(id, 'area', { commonAreaId: areaId, rejectionReason: SECRET });
            await addGroupAmenity(groupId);

            const { data, text } = await read(slug);

            const [group] = data.unitGroups;
            const [area] = data.commonAreas;
            const keys = (value: unknown) => Object.keys(value as object).sort();
            expect(keys(group)).toEqual(PUBLIC_GROUP_KEYS);
            expect(keys(area)).toEqual(PUBLIC_AREA_KEYS);
            expect(keys(group?.photos[0])).toEqual(PUBLIC_PHOTO_KEYS);
            expect(keys(area?.photos[0])).toEqual(PUBLIC_PHOTO_KEYS);
            expect(keys(group?.amenities[0])).toEqual(PUBLIC_AMENITY_KEYS);
            for (const secret of [SECRET, unitId, 'plannedUnitCount', 'STORED', 'DRAFT']) {
                expect(text).not.toContain(secret);
            }
        });
    });

    describe('photos', () => {
        it('AC-3.4: a group photo is never in the general gallery nor the cover', async () => {
            const { id, slug, groupId } = await seedSmallComplex(common);
            await addPhoto(id, 'group', { unitGroupId: groupId });

            const alone = (await read(slug)).data;
            await addPhoto(id, 'cover', { isFeatured: true });
            await addPhoto(id, 'general', { sortOrder: 1 });
            const { data } = await read(slug);

            expect(JSON.stringify(alone.media ?? {})).not.toContain(urlOf('group'));
            expect(data.media?.featuredImage?.url).toBe(urlOf('cover'));
            expect(urls(data.media?.gallery)).toEqual([urlOf('general')]);
            expect(urls(data.unitGroups[0]?.photos)).toEqual([urlOf('group')]);
        });

        it('cuts each group at max_photos_per_unit, in order, whatever the general cap', async () => {
            plan.limits = { max_photos_per_unit: 2, max_photos_per_accommodation: 0 };
            const { id, slug, groupId } = await seedSmallComplex(common);
            const other = await addGroup(id, { sortOrder: 1 });
            await addUnits(id, other, 1);
            for (const n of [3, 1, 2]) {
                await addPhoto(id, `a${n}`, { unitGroupId: groupId, sortOrder: n });
            }
            await addPhoto(id, 'b1', { unitGroupId: other });

            const { data } = await read(slug);

            expect(data.unitGroups.map(({ photos }) => urls(photos))).toEqual([
                [urlOf('a1'), urlOf('a2')],
                [urlOf('b1')]
            ]);
        });

        it('shows no group photo without the limit, and does not cache a failed plan read', async () => {
            const { id, slug, groupId } = await seedSmallComplex(common);
            await addPhoto(id, 'group', { unitGroupId: groupId });

            plan.limits = {};
            const without = await read(slug);
            plan.fails = true;
            const failed = await read(slug);

            expect(without.data.unitGroups[0]?.photos).toEqual([]);
            expect(failed.data.unitGroups[0]?.photos).toEqual([]);
            expect(failed.headers.get('cache-control')).toBe('no-store');
        });

        it.each([
            ['pending', { moderationState: 'PENDING' as const }],
            ['rejected', { moderationState: 'REJECTED' as const }],
            ['archived', { state: 'archived' as const, archivedAt: new Date() }],
            ['deleted', { deletedAt: new Date() }]
        ])('a photo that is %s is not shown and takes no place of the cap', async (_name, photo) => {
            plan.limits = { max_photos_per_unit: 1, max_photos_per_accommodation: 1 };
            const { id, slug, groupId } = await seedSmallComplex(common);
            const areaId = await addArea(id);
            for (const owner of [{ unitGroupId: groupId }, { commonAreaId: areaId }]) {
                const name = 'unitGroupId' in owner ? 'group' : 'area';
                await addPhoto(id, `${name}-hidden`, { ...owner, ...photo });
                await addPhoto(id, `${name}-shown`, { ...owner, sortOrder: 1 });
            }

            const { data } = await read(slug);

            expect(urls(data.unitGroups[0]?.photos)).toEqual([urlOf('group-shown')]);
            expect(urls(data.commonAreas[0]?.photos)).toEqual([urlOf('area-shown')]);
        });

        it('an area shows only the photos the general cap leaves, its cover included', async () => {
            plan.limits = { max_photos_per_unit: 5, max_photos_per_accommodation: 2 };
            const { id, slug } = await seedSmallComplex(common);
            const areaId = await addArea(id);
            await addPhoto(id, 'cover', { commonAreaId: areaId, isFeatured: true });
            await addPhoto(id, 'general', { sortOrder: 1 });
            await addPhoto(id, 'inside', { commonAreaId: areaId, sortOrder: 2 });
            await addPhoto(id, 'beyond', { commonAreaId: areaId, sortOrder: 3 });

            const { data, text } = await read(slug);

            expect(urls(data.media?.gallery)).toEqual([urlOf('general'), urlOf('inside')]);
            expect(urls(data.commonAreas[0]?.photos)).toEqual([urlOf('cover'), urlOf('inside')]);
            expect(text).not.toContain(urlOf('beyond'));
        });
    });

    describe('who asks, and what it costs', () => {
        it('AC-8.8: a visitor, the owner and staff receive the same body', async () => {
            const { id, slug, groupId } = await seedSmallComplex(common);
            await addUnits(id, groupId, 1, { status: 'DRAFT' });
            await addPhoto(id, 'group', { unitGroupId: groupId });

            const guest = await read(slug);
            const owner = await read(slug, actorHeaders({ id: common.ownerId }));
            const staff = await read(
                slug,
                actorHeaders({
                    id: common.ownerId,
                    role: RoleEnum.SUPER_ADMIN,
                    permissions: Object.values(PermissionEnum)
                })
            );

            expect(guest.data.unitGroups).toHaveLength(1);
            expect(owner.data).toStrictEqual(guest.data);
            expect(staff.data).toStrictEqual(guest.data);
        });

        it('a common listing answers as always plus the empty fields', async () => {
            await addPhoto(common.id, 'general');

            const { data } = await read(common.slug);

            const { family, unitNoun, unitCount, unitGroups, commonAreas, ...rest } = data;
            expect({ family, unitNoun, unitCount, unitGroups, commonAreas }).toStrictEqual(
                NO_UNITS
            );
            expect(Object.keys(rest).sort()).toEqual(COMMON_LISTING_KEYS);
            expect(urls(data.media?.gallery)).toEqual([urlOf('general')]);
        });

        it('adds no query to a common listing and three to a complex, whatever its groups', async () => {
            const small = await seedSmallComplex(common);
            const large = await seedSmallComplex(common);
            for (let n = 0; n < 4; n += 1) {
                const groupId = await addGroup(large.id, { sortOrder: n });
                await addUnits(large.id, groupId, 2);
                await addPhoto(large.id, `p${n}`, { unitGroupId: groupId });
                await addArea(large.id);
            }
            await read(common.slug); // warms the caches that live as long as the process

            const ofCommon = await statementsOf(common.slug);
            const ofSmall = await statementsOf(small.slug);
            const ofLarge = await statementsOf(large.slug);

            const naming = (table: string) =>
                ofCommon.filter((text) => text.includes(`"${table}"`)).length;
            expect(ofCommon.length).toBeGreaterThan(0);
            expect(naming('accommodation_unit')).toBe(0);
            expect(naming('accommodation_unit_group')).toBe(0);
            expect(naming('accommodation_common_area')).toBe(0);
            // The one of the general gallery, as before.
            expect(naming('accommodation_media')).toBe(1);
            expect(ofSmall).toHaveLength(ofCommon.length + 3);
            expect(ofLarge).toHaveLength(ofSmall.length);
        });

        it.each([
            ['draft', { publicationStatus: PublicationStatusEnum.DRAFT }, 404],
            [
                'hidden by billing',
                { publicationStatus: PublicationStatusEnum.UNPUBLISHED_BY_BILLING },
                404
            ],
            ['deleted', { deletedAt: new Date() }, 410]
        ])('a complex that is %s keeps its refusal', async (_name, change, status) => {
            const { id, slug } = await seedSmallComplex(common);
            await getDb().update(accommodations).set(change).where(eq(accommodations.id, id));

            const answer = await read(slug);

            expect(answer.status).toBe(status);
            expect(answer.data).toBeFalsy();
        });
    });

    describe('preview of a listing that is not published', () => {
        async function preview(listingId: string) {
            const { token } = await issueListingPreviewLink({
                vertical: VerticalEnum.ACCOMMODATION,
                listingId,
                actorId: common.ownerId
            });
            const res = await app.request('/api/v1/public/listing-preview/view', {
                method: 'POST',
                headers: { ...HEADERS, 'content-type': 'application/json' },
                body: JSON.stringify({ token })
            });
            const body = (await res.json()) as { data: { listing: Detail } };
            return { status: res.status, listing: body.data.listing };
        }

        const COMPLETE = { capacity: 4, bedrooms: 0, bathrooms: 1 };

        it('a draft shows the units it would publish, so the owner sees something', async () => {
            const { id } = await seedComplex(common, PublicationStatusEnum.DRAFT);
            const groupId = await addGroup(id, COMPLETE);
            await addUnits(id, groupId, 3, { status: 'DRAFT' });
            await addUnits(id, groupId, 1, { status: 'DRAFT', outOfService: true });
            await addUnits(id, groupId, 1, { status: 'STORED', storedAt: new Date() });
            await addUnits(id, groupId, 1, { status: 'DRAFT', deletedAt: new Date() });
            const areaId = await addArea(id);

            const { status, listing } = await preview(id);

            expect(status).toBe(200);
            expect(listing).toMatchObject({ family: 'COMPLEX', unitCount: 3 });
            expect(listing.unitGroups).toEqual([
                expect.objectContaining({ id: groupId, operativeCount: 3, price: 50_000.5 })
            ]);
            expect(JSON.stringify(listing)).not.toContain(SECRET);
            expect(listing.commonAreas.map((area) => area.id)).toEqual([areaId]);
        });

        it.each([
            ['price', { priceMinor: null }],
            ['capacity', { capacity: null }],
            ['bedrooms', { bedrooms: null }],
            ['bathrooms', { bathrooms: null }],
            ['name', { name: ' ' }]
        ])('a draft leaves out a group without %s', async (_missing, values) => {
            const { id } = await seedComplex(common, PublicationStatusEnum.DRAFT);
            await addUnits(id, await addGroup(id, { ...COMPLETE, ...values }), 1, {
                status: 'DRAFT'
            });

            const { listing } = await preview(id);

            expect(listing).toMatchObject({ unitCount: 0, unitGroups: [] });
        });

        it('an archived complex shows the same units its public page would', async () => {
            const { id, slug, groupId } = await seedSmallComplex(common);
            await addPhoto(id, 'group', { unitGroupId: groupId });
            const published = (await read(slug)).data;
            await getDb()
                .update(accommodations)
                .set({ publicationStatus: PublicationStatusEnum.ARCHIVED })
                .where(eq(accommodations.id, id));

            const { listing } = await preview(id);

            expect(published.unitGroups[0]?.photos).toHaveLength(1);
            expect(listing.unitGroups).toStrictEqual(published.unitGroups);
            expect(listing.unitCount).toBe(1);
        });
    });
});
