/**
 * The unit group photos over a smaller plan, over the real chain and a real database (HOS-55,
 * AC-16.10): the job of the scheduled change, the listener of the coverage notice, the surplus,
 * and the routes that list and restore the archived ones.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    and,
    asc,
    eq,
    getDb,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import { LimitKeyEnum, PermissionEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
});

import { initApp } from '../../../src/app';
import { subscriptionScheduledChangeJob } from '../../../src/cron/jobs/subscription-scheduled-change.job';
import { invalidateEffectiveSetsForUser } from '../../../src/utils/effective-set-cache';
import { validateApiEnv } from '../../../src/utils/env';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
import {
    drainListingCoverageRecalculations,
    subscribeListingCoverageRecalculation
} from '../../../src/utils/listing-publication/coverage-listener';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    ensureAccommodationCatalog
} from '../listing-publication/publication-routes.helpers';
import { agedUnits, type Limits, seedPlan } from './unit-downgrade.helpers';

const vertical: VerticalEnum.ACCOMMODATION = VerticalEnum.ACCOMMODATION;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const PER_UNIT = LimitKeyEnum.MAX_PHOTOS_PER_UNIT;

const app = initApp();
let stopListening: (() => void) | undefined;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    stopListening = subscribeListingCoverageRecalculation();
});
afterEach(async () => {
    await drainListingCoverageRecalculations();
    stopListening?.();
    await testDb.clean();
});
afterAll(async () => testDb.teardown());

const name = (index: number) => `https://example.test/unit-${index}.jpg`;

/** A published complex with 10 approved photos in its group, on a plan with 10 per unit. */
async function complexWithTenPhotos(target: Limits) {
    const { id: ownerId } = await createOwner();
    // The photo routes judge `edit_accommodation_info`.
    const options = { entitlements: ['edit_accommodation_info'] };
    const source = await seedPlan({ [LISTINGS]: 5, [COMPLEX]: 5, [PER_UNIT]: 10 }, options);
    const lower = await seedPlan(target, options);
    const [subscription] = await getDb()
        .insert(subscriptions)
        .values({
            userId: ownerId,
            vertical,
            ...source,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    if (!subscription) throw new Error('Subscription insert failed');
    const { listingId, groupId } = await agedUnits({ ownerId, published: 1, photo: false });
    await getDb()
        .insert(accommodationMedia)
        .values(
            Array.from({ length: 10 }, (_, index) => ({
                accommodationId: listingId,
                unitGroupId: groupId,
                url: name(index),
                moderationState: 'APPROVED' as const,
                sortOrder: index
            }))
        );

    const downgrade = async () => {
        await getDb()
            .insert(subscriptionScheduledChanges)
            .values({
                subscriptionId: subscription.id,
                targetPlanVersionId: lower.planVersionId,
                targetBillingOptionId: lower.billingOptionId,
                effectiveAt: new Date(Date.now() - 3_600_000)
            });
        const result = await subscriptionScheduledChangeJob.handler({
            logger: apiLogger,
            startedAt: new Date(),
            dryRun: false
        } as never);
        expect(result.details).toMatchObject({ applied: 1, failed: 0 });
        await drainListingCoverageRecalculations();
    };
    const notify = async () => {
        await invalidateEffectiveSetsForUser(ownerId);
        await getCoverageNotices().emitCoverageChanged({
            userId: ownerId,
            vertical,
            sourceType: 'SUBSCRIPTION',
            change: 'CHANGED'
        });
        await drainListingCoverageRecalculations();
    };
    const move = async (values: Partial<typeof subscriptions.$inferInsert>) => {
        await getDb()
            .update(subscriptions)
            .set(values)
            .where(eq(subscriptions.id, subscription.id));
        await notify();
    };
    const upgrade = () => move(source);

    const rows = () =>
        getDb()
            .select()
            .from(accommodationMedia)
            .where(
                and(
                    eq(accommodationMedia.accommodationId, listingId),
                    eq(accommodationMedia.unitGroupId, groupId)
                )
            )
            .orderBy(asc(accommodationMedia.sortOrder), asc(accommodationMedia.id));
    const urls = async (state: 'visible' | 'archived') =>
        (await rows()).filter((row) => row.state === state).map((row) => row.url);
    const idOf = async (index: number) => {
        const row = (await rows()).find(({ url }) => url === name(index));
        if (!row) throw new Error(`No photo ${index}`);
        return row.id;
    };
    const base = `/api/v1/protected/accommodations/${listingId}/unit-groups`;
    const list = async () => {
        const res = await app.request(`${base}/${groupId}/media`, {
            headers: actorHeaders({ id: ownerId })
        });
        expect(res.status).toBe(200);
        return (
            (await res.json()) as {
                data: {
                    media: { url: string }[];
                    archivedMedia?: { url: string }[];
                    maxPhotos: number | null;
                };
            }
        ).data;
    };
    const restore = async (
        index: number,
        { group = groupId, actorId = ownerId }: { group?: string; actorId?: string } = {}
    ) =>
        app.request(`${base}/${group}/media/${await idOf(index)}/restore`, {
            method: 'POST',
            headers: actorHeaders({ id: actorId })
        });

    return {
        ownerId,
        listingId,
        groupId,
        downgrade,
        upgrade,
        move,
        notify,
        urls,
        list,
        restore,
        idOf
    };
}

const FIRST_FIVE = [0, 1, 2, 3, 4].map(name);
const LAST_FIVE = [5, 6, 7, 8, 9].map(name);

describe('a downgrade to fewer photos per unit', () => {
    it('keeps the first 5, lets the owner see the rest and restore them after upgrading (AC-16.10)', async () => {
        const complex = await complexWithTenPhotos({ [LISTINGS]: 5, [COMPLEX]: 5, [PER_UNIT]: 5 });

        await complex.downgrade();

        expect(await complex.urls('visible')).toEqual(FIRST_FIVE);
        expect(await complex.urls('archived')).toEqual(LAST_FIVE);
        const listed = await complex.list();
        expect(listed.maxPhotos).toBe(5);
        expect(listed.media.map(({ url }) => url)).toEqual(FIRST_FIVE);
        expect(listed.archivedMedia?.map(({ url }) => url)).toEqual(LAST_FIVE);
        const publicDetail = await app.request(
            `/api/v1/public/accommodations/${complex.listingId}`,
            { headers: { 'user-agent': 'vitest' } }
        );
        expect(publicDetail.status).toBe(200);
        const publicBody = await publicDetail.text();
        for (const url of LAST_FIVE) expect(publicBody).not.toContain(url);

        const full = await complex.restore(7);
        expect(full.status).toBe(403);
        expect(((await full.json()) as { error: unknown }).error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 }
        });

        // The notice repeats: nothing else to do.
        await complex.notify();
        expect(await complex.urls('visible')).toEqual(FIRST_FIVE);

        await complex.upgrade();
        expect(await complex.urls('archived')).toEqual(LAST_FIVE);
        const restored = await complex.restore(7);
        expect(restored.status).toBe(201);
        expect(((await restored.json()) as { data: { media: unknown } }).data.media).toMatchObject({
            url: name(7),
            state: 'visible',
            sortOrder: 5,
            unitGroupId: complex.groupId
        });
        expect((await complex.restore(7)).status).toBe(400);
        expect(await complex.urls('visible')).toEqual([...FIRST_FIVE, name(7)]);

        const stranger = (await createOwner()).id;
        expect((await complex.restore(8, { actorId: stranger })).status).toBe(404);
        expect((await complex.restore(8, { group: randomUUID() })).status).toBe(404);
        const other = await agedUnits({ ownerId: complex.ownerId, published: 1 });
        expect((await complex.restore(8, { group: other.groupId })).status).toBe(404);
        expect(await complex.urls('visible')).toHaveLength(6);
    });

    it('to a common plan archives no photo of a group', async () => {
        const complex = await complexWithTenPhotos({ [LISTINGS]: 5 });

        await complex.downgrade();

        expect(await complex.urls('visible')).toHaveLength(10);
        expect((await complex.list()).archivedMedia).toBeUndefined();
    });

    it('archives nothing when the owner is left without coverage', async () => {
        const complex = await complexWithTenPhotos({ [LISTINGS]: 5, [COMPLEX]: 5, [PER_UNIT]: 5 });

        await complex.move({ status: 'CANCELLED' });

        expect(await complex.urls('visible')).toHaveLength(10);
    });

    it('holds the admin restore of a group photo to the cap of the group', async () => {
        const complex = await complexWithTenPhotos({ [LISTINGS]: 5, [COMPLEX]: 5, [PER_UNIT]: 5 });
        await complex.downgrade();
        const staff = (await createOwner()).id;

        const res = await app.request(
            `/api/v1/admin/accommodations/${complex.listingId}/media/${await complex.idOf(7)}/restore`,
            {
                method: 'POST',
                headers: actorHeaders({
                    id: staff,
                    role: RoleEnum.ADMIN,
                    permissions: [
                        PermissionEnum.ACCESS_PANEL_ADMIN,
                        PermissionEnum.ACCESS_API_ADMIN,
                        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
                        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
                    ]
                })
            }
        );

        expect(res.status).toBe(403);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
            'LIMIT_REACHED'
        );
        expect(await complex.urls('visible')).toHaveLength(5);
    });
});
