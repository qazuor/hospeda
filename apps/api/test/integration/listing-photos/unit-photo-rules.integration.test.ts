/**
 * The photos of the unit groups and of the common areas (HOS-4471, HOS-4473), over the real routes
 * and a real database: both caps with two requests at once, whose cap it is, what counts, what is
 * not of the listing, and that no route gives a photo two owners.
 *
 * The plan of each user is `plans.limits`, except in the trial, where every port is the real one.
 */
import {
    accommodationCommonAreas,
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    and,
    asc,
    eq,
    getDb,
    plans as planTable,
    planVersionLimits,
    planVersions,
    sql
} from '@repo/db';
import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    TRIAL_PLAN_ROLE,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const plans = vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return { real: false, limits: {} as Record<string, Record<string, number>> };
});
// No image provider: removing a photo only touches its row.
vi.mock('../../../src/services/media', () => ({
    getMediaProvider: () => null,
    initializeMediaProvider: () => undefined
}));
vi.mock('../../../src/utils/listing-access/ports', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/listing-access/ports')>();
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        ...actual,
        getListingAccessPorts: () => {
            const ports = actual.getListingAccessPorts();
            if (plans.real) return ports;
            return {
                ...ports,
                billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
                listingLimitDelta: async () => [],
                preTrialDraftLimits: async () => new Map(),
                effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                    rehydrateEffectiveSet({
                        version: 1,
                        userId,
                        vertical,
                        hasLiveNonTrialTitle: true,
                        inheritsTouristVip: false,
                        entries: [
                            { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                            ...Object.entries(plans.limits[userId] ?? {}).map(([key, value]) => ({
                                key,
                                value,
                                strategy: 'SUM' as const
                            }))
                        ]
                    })
            };
        }
    };
});

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createTrial,
    createVerticalDestination,
    ensureAccommodationCatalog
} from '../listing-publication/publication-routes.helpers';

const app = initApp();
const UNIT_KEY = 'max_photos_per_unit';
const GENERAL_KEY = 'max_photos_per_accommodation';

let ownerId: string;
let listingId: string;
let groupId: string;
let areaId: string;
/** Another listing of the SAME owner, with a group, an area and a photo of its own. */
let other: { listingId: string; groupId: string; areaId: string; photoId: string };

const url = (name: string, listing = listingId) =>
    `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/accommodations/${listing}/gallery/${name}.jpg`;

async function call(
    method: string,
    path: string,
    body?: unknown,
    actor: { id: string; role?: RoleEnum; permissions?: PermissionEnum[] } = { id: ownerId }
) {
    const response = await app.request(`/api/v1/protected/accommodations/${listingId}${path}`, {
        method,
        headers: actorHeaders(actor),
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const json = (await response.json()) as {
        data?: Record<string, unknown> & { media?: Record<string, unknown> };
        error?: { code: string; details?: unknown };
    };
    return { status: response.status, ...json };
}
type Answer = Awaited<ReturnType<typeof call>>;

const toGroup = (name: string, group = groupId, actor?: Parameters<typeof call>[3]) =>
    call('POST', `/unit-groups/${group}/media`, { url: url(name) }, actor);
const toGallery = (name: string, extra: Record<string, unknown> = {}) =>
    call('POST', '/media', { url: url(name), ...extra });
const outcome = ({ status, error }: Answer) => [status, error?.code];

const rows = (listing = listingId) =>
    getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, listing))
        .orderBy(asc(accommodationMedia.createdAt));

async function insertPhoto(
    values: Partial<typeof accommodationMedia.$inferInsert>,
    name: string
): Promise<string> {
    const [row] = await getDb()
        .insert(accommodationMedia)
        .values({
            accommodationId: listingId,
            url: url(name),
            moderationState: 'APPROVED',
            sortOrder: 0,
            ...values
        })
        .returning({ id: accommodationMedia.id });
    return row?.id ?? '';
}

async function createComplex() {
    const id = await createListing({
        ownerId,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT,
        complete: false
    });
    await getDb()
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, id));
    const [group] = await getDb()
        .insert(accommodationUnitGroups)
        .values({ accommodationId: id, name: 'Para 4' })
        .returning();
    const [area] = await getDb()
        .insert(accommodationCommonAreas)
        .values({ accommodationId: id, kind: 'POOL', name: 'Pileta' })
        .returning();
    return { listingId: id, groupId: group?.id ?? '', areaId: area?.id ?? '' };
}

/** Two requests that both passed step 7 and now wait for the listing; then they go on. */
async function together(requests: readonly (() => Promise<Answer>)[]): Promise<Answer[]> {
    let running: Promise<Answer>[] = [];
    await getDb().transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, listingId))
            .for('update');
        running = requests.map((request) => request());
        await expect
            .poll(
                async () => {
                    const { rows: waiting } = await getDb().execute(
                        sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    return (waiting[0] as { n: number }).n;
                },
                { timeout: 15_000 }
            )
            .toBe(requests.length);
    });
    return Promise.all(running);
}

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});

beforeEach(async () => {
    plans.real = false;
    ownerId = (await createOwner()).id;
    ({ listingId, groupId, areaId } = await createComplex());
    const second = await createComplex();
    const photoId = await insertPhoto(
        { accommodationId: second.listingId, url: url('theirs', second.listingId) },
        'theirs'
    );
    other = { ...second, photoId };
    plans.limits = { [ownerId]: { [UNIT_KEY]: 2, [GENERAL_KEY]: 2 } };
});

afterAll(async () => testDb.teardown());

describe('the caps', () => {
    it('one of two simultaneous photos of a group stays out of the last place (AC-3.3)', async () => {
        await toGroup('first');

        const answers = await together([() => toGroup('left'), () => toGroup('right')]);

        expect(answers.map(({ status }) => status).sort()).toEqual([201, 403]);
        expect(answers.find(({ status }) => status === 403)?.error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: UNIT_KEY, currentCount: 2, maxAllowed: 2 }
        });
        expect(await rows()).toHaveLength(2);
    });

    it('one of two simultaneous general photos does too, with an area or not', async () => {
        await toGallery('first');

        const answers = await together([
            () => toGallery('left', { commonAreaId: areaId }),
            () => toGallery('right')
        ]);

        expect(answers.map(({ status }) => status).sort()).toEqual([201, 403]);
        expect(answers.find(({ status }) => status === 403)?.error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: GENERAL_KEY, currentCount: 2, maxAllowed: 2 }
        });
        expect(await rows()).toHaveLength(2);
    });

    it('a plan without the key gives no photo of a unit, and an unlimited one gives any', async () => {
        plans.limits[ownerId] = { [GENERAL_KEY]: 2 };
        const without = await toGroup('none');
        plans.limits[ownerId] = { [UNIT_KEY]: UNLIMITED_LIMIT_VALUE };
        const unlimited = [await toGroup('a'), await toGroup('b'), await toGroup('c')];

        expect(outcome(without)).toEqual([403, 'LIMIT_REACHED']);
        expect(unlimited.map(({ status }) => status)).toEqual([201, 201, 201]);
    });

    it('is the one of the owner when staff uploads, whatever staff has', async () => {
        const staff = {
            id: (await createOwner()).id,
            role: RoleEnum.ADMIN,
            permissions: [
                PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT,
                PermissionEnum.ACCOMMODATION_UPDATE_ANY,
                PermissionEnum.ACCOMMODATION_VIEW_ALL
            ]
        };
        plans.limits[staff.id] = { [UNIT_KEY]: 50 };
        plans.limits[ownerId] = { [UNIT_KEY]: 1 };

        const first = await toGroup('a', groupId, staff);
        const second = await toGroup('b', groupId, staff);
        plans.limits[staff.id] = {};
        plans.limits[ownerId] = { [UNIT_KEY]: 2 };
        const third = await toGroup('c', groupId, staff);

        expect([first, second, third].map(({ status }) => status)).toEqual([201, 403, 201]);
        expect(second.error?.details).toMatchObject({ limitKey: UNIT_KEY, maxAllowed: 1 });
    });

    it('do not count an archived or a deleted photo', async () => {
        for (const owner of [{ unitGroupId: groupId }, { commonAreaId: areaId }]) {
            const name = Object.keys(owner)[0];
            await insertPhoto(
                { ...owner, state: 'archived', archivedAt: new Date() },
                `${name}-archived`
            );
            await insertPhoto({ ...owner, deletedAt: new Date() }, `${name}-deleted`);
        }

        expect((await toGroup('a')).status).toBe(201);
        expect((await toGroup('b')).status).toBe(201);
        expect((await toGroup('c')).status).toBe(403);
        expect((await toGallery('d')).status).toBe(201);
        expect((await toGallery('e', { commonAreaId: areaId })).status).toBe(201);
        expect((await toGallery('f')).status).toBe(403);
    });

    it('a common listing keeps its own: the gallery without the cover', async () => {
        await getDb()
            .update(accommodations)
            .set({ family: 'SINGLE', unitNoun: null })
            .where(eq(accommodations.id, listingId));
        await insertPhoto({ isFeatured: true }, 'cover');

        const answers = [await toGallery('a'), await toGallery('b'), await toGallery('c')];

        expect(answers.map(({ status }) => status)).toEqual([201, 201, 403]);
        expect(answers[2]?.error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: GENERAL_KEY, currentCount: 2, maxAllowed: 2 }
        });
        expect(outcome(await toGroup('d'))).toEqual([422, 'FAMILY_HAS_NO_UNITS']);
    });
});

describe('the trial, with the real plans', () => {
    beforeAll(async () => {
        await ensureAccommodationCatalog();
        const trialVersions = await getDb()
            .select({ planVersionId: planVersions.id })
            .from(planVersions)
            .innerJoin(planTable, eq(planVersions.planId, planTable.id))
            .where(
                and(
                    eq(planTable.vertical, 'accommodation'),
                    eq(planTable.role, TRIAL_PLAN_ROLE),
                    eq(planVersions.current, true)
                )
            );
        // What data migration 0261 writes in a real environment, through the same lane.
        await getDb().transaction(async (tx) => {
            await tx.execute(
                sql`select set_config('hospeda.catalog_additive_grant', 'HOS-55', true)`
            );
            await tx
                .insert(planVersionLimits)
                .values(trialVersions.map((version) => ({ ...version, key: UNIT_KEY, value: 5 })));
        });
    });

    beforeEach(() => {
        plans.real = true;
    });

    it.each([
        ['a draft before it starts (AC-15.7)', false],
        ['a listing on trial (AC-15.8)', true]
    ])('%s takes five photos per group, and not the sixth', async (_name, started) => {
        if (started) await createTrial({ userId: ownerId, status: 'TRIAL_ACTIVE' });

        const answers: Answer[] = [];
        for (let index = 0; index < 6; index++) answers.push(await toGroup(`g${index}`));

        expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201, 201, 403]);
        expect(answers[5]?.error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: UNIT_KEY, currentCount: 5, maxAllowed: 5 }
        });
    });
});

describe('what is not of the listing', () => {
    it('answers 404, even when the same owner has it, and changes nothing', async () => {
        const mine = await insertPhoto({}, 'mine');
        await getDb()
            .update(accommodationUnitGroups)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnitGroups.id, groupId));
        await getDb()
            .update(accommodationCommonAreas)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationCommonAreas.id, areaId));
        const before = [await rows(), await rows(other.listingId)];

        const answers = [
            await toGroup('x', other.groupId),
            await toGroup('x', groupId),
            await call('PUT', `/unit-groups/${other.groupId}/media/order`, { mediaIds: [] }),
            await call('PUT', `/unit-groups/${groupId}/media/order`, { mediaIds: [] }),
            await toGallery('x', { commonAreaId: other.areaId }),
            await toGallery('x', { commonAreaId: areaId }),
            await call('PATCH', `/media/${mine}`, { commonAreaId: other.areaId }),
            await call('PATCH', `/media/${mine}`, { commonAreaId: areaId }),
            await call('PATCH', `/media/${other.photoId}`, { commonAreaId: null }),
            await call('PATCH', `/common-areas/${other.areaId}`, { name: 'X' }),
            await call('DELETE', `/common-areas/${other.areaId}`),
            await call('DELETE', `/common-areas/${areaId}`)
        ];

        expect(answers.map(outcome)).toEqual(answers.map(() => [404, 'NOT_FOUND']));
        expect([await rows(), await rows(other.listingId)]).toEqual(before);
    });

    it('nor is the listing of somebody else, before looking at its groups or its plan', async () => {
        const stranger = { id: (await createOwner()).id };
        const answers = [
            await toGroup('x', groupId, stranger),
            await call('PUT', `/unit-groups/${groupId}/media/order`, { mediaIds: [] }, stranger),
            await call('GET', '/common-areas', undefined, stranger),
            await call('POST', '/common-areas', { kind: 'POOL', name: 'X' }, stranger),
            await call('PATCH', `/common-areas/${areaId}`, { name: 'X' }, stranger),
            await call('DELETE', `/common-areas/${areaId}`, undefined, stranger)
        ];

        expect(answers.map(outcome)).toEqual(answers.map(() => [404, 'NOT_FOUND']));
        expect(await rows()).toEqual([]);
    });

    it('the body is judged first, then the plan, then the group', async () => {
        plans.limits[ownerId] = {};
        const path = `/unit-groups/${other.groupId}/media`;

        expect((await call('POST', path, { caption: 'x' })).status).toBe(400);
        expect((await call('POST', path, { url: url('x') })).status).toBe(403);
        plans.limits[ownerId] = { [UNIT_KEY]: 1 };
        expect((await call('POST', path, { url: url('x') })).status).toBe(404);
    });
});

describe('a photo has one owner', () => {
    it('no route gives an area to the photo of a group, or a group to a general one', async () => {
        const inGroup = String((await toGroup('cabin')).data?.media?.id);
        const general = String((await toGallery('pool')).data?.media?.id);
        await call('PATCH', `/media/${general}`, { commonAreaId: areaId, unitGroupId: groupId });
        await toGallery('both', { commonAreaId: areaId, unitGroupId: groupId });
        const cover = await call('POST', '/media/featured', {
            url: url('cover'),
            commonAreaId: areaId,
            unitGroupId: groupId
        });

        expect(outcome(await call('PATCH', `/media/${inGroup}`, { commonAreaId: areaId }))).toEqual(
            [400, 'VALIDATION_ERROR']
        );
        expect(
            outcome(
                await call('POST', `/unit-groups/${groupId}/media`, {
                    url: url('x'),
                    commonAreaId: areaId
                })
            )
        ).toEqual([400, 'VALIDATION_ERROR']);
        expect(cover.status).toBe(201);
        expect(
            (await rows()).map((row) => [
                row.url.replace(/^.*\/(.*)\.jpg$/, '$1'),
                row.unitGroupId,
                row.commonAreaId
            ])
        ).toEqual([
            ['cabin', groupId, null],
            ['pool', null, areaId],
            ['both', null, areaId],
            ['cover', null, null]
        ]);
    });

    it('the one of a group is never the cover of the listing (AC-3.6)', async () => {
        const id = String((await toGroup('cabin')).data?.media?.id);

        expect(outcome(await call('PUT', `/media/${id}/featured`))).toEqual([
            422,
            'UNIT_PHOTO_CANNOT_BE_COVER'
        ]);
        expect((await rows())[0]?.isFeatured).toBe(false);
    });

    it('answers no reviewer nor uploader of the photo', async () => {
        const { data } = await toGroup('cabin');

        expect(data?.media).toMatchObject({ unitGroupId: groupId, sortOrder: 0 });
        for (const field of ['uploadedById', 'createdById', 'updatedById', 'reviewedById']) {
            expect(data?.media).not.toHaveProperty(field);
        }
    });
});
