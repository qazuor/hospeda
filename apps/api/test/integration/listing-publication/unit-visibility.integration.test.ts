/**
 * Choosing which units guests see (HOS-4483), over the real routes, the real plan catalog and a
 * real database: `POST /publish` with `unitIds` and `POST /units/visibility`, all or nothing. Only
 * the refresh of the page is replaced.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    domainEventModel,
    emailOutbox,
    eq,
    getDb
} from '@repo/db';
import { LimitKeyEnum, PermissionEnum, PublicationStatusEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return { revalidate: vi.fn(async (_input: unknown) => undefined) };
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
                afterCommit: { ...ports.afterCommit, revalidate: doubles.revalidate }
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
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { ownerWithPlan, seedUnits } from './unit-publication.helpers';
import { callAs, publishedOf, UNIT_LIMIT, unitOwner } from './unit-visibility.helpers';

const app = initApp();
const { DRAFT, PUBLISHED } = PublicationStatusEnum;
let ownerId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    ownerId = await unitOwner();
    doubles.revalidate.mockClear();
});
afterAll(async () => testDb.teardown());

const call = (method: string, path: string, body?: unknown, id = ownerId) =>
    callAs(app, { id }, method, path, body);
const publishListing = (listingId: string, unitIds?: readonly string[]) =>
    call('POST', `${listingId}/publish`, unitIds && { unitIds });
const setVisibility = (
    listingId: string,
    { publish = [], hide = [] }: { publish?: readonly string[]; hide?: readonly string[] }
) => call('POST', `${listingId}/units/visibility`, { publish, hide });

/** The edits registered for a listing, oldest first. */
const editsOf = async (entityId: string) =>
    (await domainEventModel.findByEntity({ entityType: 'accommodation', entityId }))
        .filter(({ eventType }) => eventType === 'listing.edited')
        .map(({ actorType, actorId, changes }) => ({
            actorType,
            actorId,
            fields: changes.map(({ field }) => field)
        }));

async function statusOf(listingId: string) {
    const [row] = await getDb()
        .select({ status: accommodations.publicationStatus })
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    return row?.status;
}

/** A second group of the listing, without a price nor a photo, with one draft unit. */
async function incompleteUnit(listingId: string): Promise<string> {
    const [group] = await getDb()
        .insert(accommodationUnitGroups)
        .values({
            accommodationId: listingId,
            name: 'Para 2',
            capacity: 2,
            bedrooms: 1,
            bathrooms: 1
        })
        .returning();
    const [unit] = await getDb()
        .insert(accommodationUnits)
        .values({
            accommodationId: listingId,
            unitGroupId: group?.id ?? '',
            name: 'Incompleta',
            sortOrder: 9
        })
        .returning();
    return unit?.id ?? '';
}

describe('POST /publish with unitIds', () => {
    it('publishes those units and no other', async () => {
        const { listingId, drafts } = await seedUnits({
            ownerId,
            status: DRAFT,
            drafts: 3,
            complete: true
        });
        const chosen = drafts.slice(1);

        const { status } = await publishListing(listingId, chosen);

        expect(status).toBe(201);
        expect(await statusOf(listingId)).toBe(PUBLISHED);
        expect((await publishedOf(listingId)).sort()).toEqual([...chosen].sort());
    });

    it('names every unit that is not ready, and publishes nothing (AC-4.10)', async () => {
        const { listingId, drafts } = await seedUnits({
            ownerId,
            status: DRAFT,
            drafts: 1,
            complete: true
        });
        const broken = await incompleteUnit(listingId);

        const { status, error } = await publishListing(listingId, [...drafts, broken]);

        expect(status).toBe(422);
        expect(error).toMatchObject({
            code: 'UNIT_INCOMPLETE',
            details: { units: [{ id: broken, missing: ['price', 'photo'] }] }
        });
        expect(await statusOf(listingId)).toBe(DRAFT);
        expect(await publishedOf(listingId)).toEqual([]);
    });

    it('answers the cap with its three numbers (AC-4.3)', async () => {
        const { listingId, drafts } = await seedUnits({
            ownerId,
            status: DRAFT,
            drafts: UNIT_LIMIT + 1,
            complete: true
        });

        const { status, error } = await publishListing(listingId, drafts);

        expect(status).toBe(403);
        expect(error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: 'max_complex_units', currentCount: 0, maxAllowed: UNIT_LIMIT }
        });
        expect(await publishedOf(listingId)).toEqual([]);
    });

    it('answers the same for a foreign, an unknown and a deleted unit', async () => {
        const mine = await seedUnits({ ownerId, status: DRAFT, drafts: 2, complete: true });
        const other = await seedUnits({ ownerId, drafts: 1 });
        const [deleted = '', live = ''] = mine.drafts;
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, deleted));

        const answers = [];
        for (const id of [other.drafts[0] ?? '', randomUUID(), deleted])
            answers.push(await publishListing(mine.listingId, [live, id]));

        expect(answers[0]).toMatchObject({ status: 404, error: { code: 'NOT_FOUND' } });
        expect(answers[1]).toEqual(answers[0]);
        expect(answers[2]).toEqual(answers[0]);
        expect(await publishedOf(mine.listingId)).toEqual([]);
    });

    it('answers 400 to a bad list, and to any list in a common listing', async () => {
        const { listingId, drafts } = await seedUnits({
            ownerId,
            status: DRAFT,
            drafts: 1,
            complete: true
        });
        const [id = ''] = drafts;
        for (const unitIds of [[], [id, id], [id, id.toUpperCase()], ['x']])
            expect((await publishListing(listingId, unitIds)).error?.code).toBe('VALIDATION_ERROR');
        expect(await statusOf(listingId)).toBe(DRAFT);
    });

    it('a common listing takes no list, and goes out without it', async () => {
        const seller = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 1 }, 'SINGLE', [
            'publish_accommodations'
        ]);
        const listingId = await createListing({
            ownerId: seller,
            destinationId: await createVerticalDestination(),
            status: DRAFT,
            complete: true
        });
        const publish = (body?: unknown) => call('POST', `${listingId}/publish`, body, seller);

        expect(await publish({ unitIds: [randomUUID()] })).toMatchObject({
            status: 400,
            error: { code: 'VALIDATION_ERROR' }
        });
        expect(await statusOf(listingId)).toBe(DRAFT);
        expect((await publish()).status).toBe(201);
    });
});

describe('POST /units/visibility', () => {
    it('swaps one unit for another with the cap full, and answers as GET /units (AC-5.3)', async () => {
        const seeded = await seedUnits({ ownerId, published: UNIT_LIMIT, drafts: 1 });
        const [out = ''] = seeded.published;

        const { status, data } = await setVisibility(seeded.listingId, {
            publish: seeded.drafts,
            hide: [out]
        });

        expect(status).toBe(200);
        expect((await publishedOf(seeded.listingId)).sort()).toEqual(
            [...seeded.published.slice(1), ...seeded.drafts].sort()
        );
        const read = await call('GET', `${seeded.listingId}/units`);
        expect(data).toEqual({ groups: read.data?.groups, usage: read.data?.usage });
        expect(data?.usage).toEqual({
            limitKey: 'max_complex_units',
            published: UNIT_LIMIT,
            max: UNIT_LIMIT
        });
        expect(doubles.revalidate).toHaveBeenCalledExactlyOnceWith({
            vertical: 'accommodation',
            listingIds: [seeded.listingId]
        });
        // One event for the whole change (HOS-4476).
        expect(await editsOf(seeded.listingId)).toEqual([
            { actorType: 'owner', actorId: ownerId, fields: ['units'] }
        ]);
    });

    it('one more than the cap changes nothing, not even what it hides', async () => {
        const seeded = await seedUnits({ ownerId, published: UNIT_LIMIT, drafts: 2 });

        const { status, error } = await setVisibility(seeded.listingId, {
            publish: seeded.drafts,
            hide: seeded.published.slice(0, 1)
        });

        expect(status).toBe(403);
        expect(error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: {
                limitKey: 'max_complex_units',
                currentCount: UNIT_LIMIT,
                maxAllowed: UNIT_LIMIT
            }
        });
        expect((await publishedOf(seeded.listingId)).sort()).toEqual([...seeded.published].sort());
        expect(doubles.revalidate).not.toHaveBeenCalled();
        expect(await editsOf(seeded.listingId)).toEqual([]);
    });

    it('hiding one frees its place and keeps its photos (AC-5.1)', async () => {
        const seeded = await seedUnits({ ownerId, published: UNIT_LIMIT, drafts: 1 });

        const { status, data } = await setVisibility(seeded.listingId, {
            hide: seeded.published.slice(0, 1)
        });

        expect(status).toBe(200);
        expect(data?.usage).toMatchObject({ published: UNIT_LIMIT - 1 });
        expect((await setVisibility(seeded.listingId, { publish: seeded.drafts })).status).toBe(
            200
        );
        const photos = await getDb()
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.unitGroupId, seeded.groupId));
        expect(photos).toMatchObject([{ state: 'visible', deletedAt: null }]);
    });

    it('a new unit of a published listing waits in draft (AC-4.9)', async () => {
        const seeded = await seedUnits({ ownerId, published: 1 });

        const added = await call(
            'POST',
            `${seeded.listingId}/unit-groups/${seeded.groupId}/units`,
            { count: 1 }
        );
        const [unit] = added.data?.units as { id: string; status: string }[];

        expect(unit?.status).toBe('DRAFT');
        expect(await publishedOf(seeded.listingId)).toEqual(seeded.published);
        await setVisibility(seeded.listingId, { publish: [unit?.id ?? ''] });
        expect(await publishedOf(seeded.listingId)).toContain(unit?.id);
    });

    it('a stored unit comes back only when there is room (AC-5.10)', async () => {
        const seeded = await seedUnits({ ownerId, published: UNIT_LIMIT, drafts: 1 });
        await getDb()
            .update(accommodationUnits)
            .set({ status: 'STORED', storedAt: new Date() })
            .where(eq(accommodationUnits.id, seeded.drafts[0] ?? ''));

        const full = await setVisibility(seeded.listingId, { publish: seeded.drafts });
        const swapped = await setVisibility(seeded.listingId, {
            publish: seeded.drafts,
            hide: seeded.published.slice(0, 1)
        });

        expect(full).toMatchObject({ status: 403, error: { code: 'LIMIT_REACHED' } });
        expect(swapped.status).toBe(200);
        expect(await publishedOf(seeded.listingId)).toContain(seeded.drafts[0]);
    });

    it('an incomplete unit stops the complete one that goes with it (AC-4.10)', async () => {
        const seeded = await seedUnits({ ownerId, published: 1, drafts: 1 });
        const broken = await incompleteUnit(seeded.listingId);

        const { status, error } = await setVisibility(seeded.listingId, {
            publish: [...seeded.drafts, broken]
        });

        expect(status).toBe(422);
        expect(error).toMatchObject({
            code: 'UNIT_INCOMPLETE',
            details: { units: [{ id: broken, missing: ['price', 'photo'] }] }
        });
        expect(await publishedOf(seeded.listingId)).toEqual(seeded.published);
        expect(doubles.revalidate).not.toHaveBeenCalled();
    });

    it('a published listing keeps a unit in service (AC-5.2)', async () => {
        const seeded = await seedUnits({ ownerId, published: 2, broken: 1 });

        const { status, error } = await setVisibility(seeded.listingId, {
            hide: seeded.published.slice(1)
        });

        expect(status).toBe(409);
        expect(error?.code).toBe('LAST_OPERATIVE_UNIT');
        expect(await publishedOf(seeded.listingId)).toHaveLength(2);
        expect(doubles.revalidate).not.toHaveBeenCalled();
    });

    it('a draft listing hides all of them, and refreshes no page', async () => {
        const seeded = await seedUnits({ ownerId, status: DRAFT, published: 2 });

        const { status } = await setVisibility(seeded.listingId, { hide: seeded.published });

        expect(status).toBe(200);
        expect(await publishedOf(seeded.listingId)).toEqual([]);
        expect(doubles.revalidate).not.toHaveBeenCalled();
    });

    it.each([
        DRAFT,
        PublicationStatusEnum.MODERATED
    ])('publishes nothing in a listing that is %s, and does not tell a foreign unit apart (AC-4.13)', async (listingStatus) => {
        const seeded = await seedUnits({ ownerId, status: listingStatus, drafts: 1 });

        const own = await setVisibility(seeded.listingId, { publish: seeded.drafts });
        const unknown = await setVisibility(seeded.listingId, { publish: [randomUUID()] });

        expect(own).toMatchObject({
            status: 409,
            error: { code: 'LISTING_NOT_PUBLISHED', details: { status: listingStatus } }
        });
        expect(unknown).toEqual(own);
        expect(await publishedOf(seeded.listingId)).toEqual([]);
    });

    it('answers 404 in an archived listing and in one of somebody else', async () => {
        const archived = await seedUnits({
            ownerId,
            status: PublicationStatusEnum.ARCHIVED,
            published: 1
        });
        const strangerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 5 });
        const foreign = await seedUnits({ ownerId: strangerId, published: 2 });

        for (const { listingId, published } of [archived, foreign]) {
            const { status, error } = await setVisibility(listingId, {
                hide: published.slice(0, 1)
            });
            expect([status, error?.code]).toEqual([404, 'NOT_FOUND']);
            expect(await publishedOf(listingId)).toEqual(published);
        }
    });

    it('a foreign, an unknown and a deleted unit are the same 404, and nothing changes', async () => {
        const mine = await seedUnits({ ownerId, published: 2, drafts: 1 });
        const other = await seedUnits({ ownerId, drafts: 1 });
        const [deleted = ''] = mine.drafts;
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, deleted));

        const answers = [];
        for (const id of [other.drafts[0] ?? '', randomUUID(), deleted]) {
            for (const list of ['publish', 'hide'] as const) {
                answers.push(
                    await setVisibility(
                        mine.listingId,
                        list === 'publish'
                            ? { publish: [id], hide: mine.published.slice(0, 1) }
                            : { hide: [...mine.published.slice(0, 1), id] }
                    )
                );
            }
        }

        expect(answers[0]).toMatchObject({ status: 404, error: { code: 'NOT_FOUND' } });
        for (const answer of answers) expect(answer).toEqual(answers[0]);
        expect(await publishedOf(mine.listingId)).toEqual(mine.published);
        expect(await publishedOf(other.listingId)).toEqual([]);
    });

    it('a request that leaves everything as it was refreshes nothing', async () => {
        const seeded = await seedUnits({ ownerId, published: 1 });

        expect((await setVisibility(seeded.listingId, { publish: seeded.published })).status).toBe(
            200
        );
        expect(doubles.revalidate).not.toHaveBeenCalled();
        expect(await editsOf(seeded.listingId)).toEqual([]);
    });

    it('when the event cannot be written, no unit changes and no page is refreshed', async () => {
        const seeded = await seedUnits({ ownerId, published: 2 });
        const insert = vi
            .spyOn(domainEventModel, 'insert')
            .mockRejectedValueOnce(new Error('no event'));

        const { status } = await setVisibility(seeded.listingId, {
            hide: seeded.published.slice(0, 1)
        });

        expect(insert).toHaveBeenCalled();
        expect(status).toBe(500);
        expect((await publishedOf(seeded.listingId)).sort()).toEqual([...seeded.published].sort());
        expect(doubles.revalidate).not.toHaveBeenCalled();
    });
});

describe('support edits the units of a client on the website (AC-19.2)', () => {
    it('leaves the event with the reason, and the owner sees it as in any listing', async () => {
        const seeded = await seedUnits({ ownerId, published: 2 });
        const support = (await createOwner()).id;
        const asSupport = (method: string, path: string, body: unknown) =>
            app.request(`/api/v1/protected/accommodations/${seeded.listingId}/${path}`, {
                method,
                headers: {
                    ...actorHeaders({
                        id: support,
                        role: RoleEnum.ADMIN,
                        permissions: [
                            PermissionEnum.ACCOMMODATION_UPDATE_ANY,
                            PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
                        ]
                    }),
                    'x-action-reason': 'La clienta lo pidió por teléfono'
                },
                body: JSON.stringify(body)
            });

        const hidden = await asSupport('POST', 'units/visibility', {
            publish: [],
            hide: seeded.published.slice(0, 1)
        });
        const priced = await asSupport('PATCH', `unit-groups/${seeded.groupId}`, {
            version: 1,
            price: 77_000
        });

        expect([hidden.status, priced.status]).toEqual([200, 200]);
        expect(await editsOf(seeded.listingId)).toEqual([
            { actorType: 'admin', actorId: support, fields: ['units'] },
            { actorType: 'admin', actorId: support, fields: ['unitGroups'] }
        ]);
        const { data } = await call('GET', `${seeded.listingId}/support-edits`);
        expect(data?.items).toMatchObject([{ parts: ['units'] }, { parts: ['units'] }]);
        const emails = await getDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, ownerId));
        expect(emails).toEqual([]);
    });
});
