/**
 * HOS-55 U13.11 — somebody writes to an origin from another connection while a merge retires it,
 * against PostgreSQL. Whoever waited finds the listing gone and leaves nothing in it. The export
 * link and the new connection are in
 * `apps/api/test/integration/listing-publication/apply-merge.integration.test.ts`.
 */
import { EntityTypeEnum, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    addOccupancy,
    batchToggleOccupancy,
    updateOccupancyEvent
} from '../../../src/services/accommodation/accommodation.occupancy';
import { AlertSubscriptionService } from '../../../src/services/alert/alert-subscription.service';
import { ConversationService } from '../../../src/services/conversation/conversation.service';
import { UserBookmarkService } from '../../../src/services/userBookmark/userBookmark.service';
import type { Actor } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    publishFor,
    seedGuest,
    stepsWith,
    untilSomebodyWaits,
    writer
} from './conversion-guests.helpers';
import {
    cleanRelated,
    mergeOf,
    readEverything,
    rowsOf,
    seedFavorite
} from './conversion-related.helpers';
import { closeServiceTestPool } from './helpers';

afterEach(cleanRelated);
afterAll(closeServiceTestPool);

const DAY = '2030-02-10';
const config = { logger: createLoggerMock() };
type Merge = Awaited<ReturnType<typeof mergeOf>>;

/** Asks for something once the origin is retired and before the merge is over. */
async function whileRetired<T>(merge: Merge, ask: () => Promise<T>): Promise<T> {
    let asked: Promise<T> | undefined;
    await merge.apply({
        steps: await publishFor(
            merge,
            stepsWith('finish', async () => {
                asked = ask();
                // It is awaited after the merge: until then nobody handles a refusal.
                asked.catch(() => undefined);
                await untilSomebodyWaits();
            })
        )
    });
    return (await asked) as T;
}

const person = (id: string, permission: PermissionEnum): Actor => ({
    id,
    roles: [],
    permissions: [permission]
});

const save = (userId: string, entityId: string) =>
    new UserBookmarkService(config).createRecordingFavoriteActivity(
        person(userId, PermissionEnum.USER_BOOKMARK_CREATE),
        { userId, entityId, entityType: EntityTypeEnum.ACCOMMODATION } as never,
        'account'
    );

describe('while a merge retires an origin', () => {
    it('a new inquiry waits, is told it does not exist, and leaves no row and no email', async () => {
        const merge = await mergeOf(async () => undefined);
        const mails: unknown[] = [];
        const inquiries = new ConversationService(config, {
            authSecret: 'x'.repeat(40),
            siteUrl: 'https://web.test',
            apiUrl: 'https://api.test',
            mailer: {
                sendVerificationEmail: async (payload) => void mails.push(payload),
                sendAccessLinkEmail: async () => undefined
            }
        });

        const { error } = await whileRetired(merge, () =>
            inquiries.initiateAnonymous(writer(crypto.randomUUID()), {
                accommodationId: merge.sourceId,
                guestName: 'Ana',
                guestEmail: `${crypto.randomUUID()}@guest.test`,
                message: 'Hola'
            })
        );

        expect(error).toMatchObject({ code: 'NOT_FOUND', reason: 'ACCOMMODATION_DELETED' });
        const all = await readEverything([merge.targetId, merge.sourceId]);
        expect(all['conversations.accommodation_id']).toEqual([]);
        expect(mails).toEqual([]);
    });

    it.each([
        [
            'one day',
            (actor: Actor, accommodationId: string) =>
                addOccupancy({ actor, input: { accommodationId, date: DAY } })
        ],
        [
            'several days',
            (actor: Actor, accommodationId: string) =>
                batchToggleOccupancy({
                    actor,
                    input: { accommodationId, dates: [DAY], isBlocked: true }
                })
        ],
        [
            'an event',
            (actor: Actor, accommodationId: string) =>
                updateOccupancyEvent({
                    actor,
                    accommodationId,
                    oldStartDate: DAY,
                    oldEndDate: DAY,
                    newStartDate: DAY,
                    newEndDate: DAY
                })
        ]
    ])('%s blocked by its owner is refused and not lost in silence', async (_what, block) => {
        const merge = await mergeOf(async () => undefined);
        const owner = person(merge.ownerId, PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE);

        await expect(
            whileRetired(merge, () => block(owner, merge.sourceId) as Promise<unknown>)
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });

        expect(await rowsOf('accommodation_occupancy', merge.sourceId)).toEqual([]);
        expect(await rowsOf('accommodation_occupancy', merge.targetId)).toEqual([]);
        // On a listing that nobody retires the same write goes through.
        const common = await mergeOf(async () => undefined);
        const own = person(common.ownerId, PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE);
        await block(own, common.sourceId);
        expect(await rowsOf('accommodation_occupancy', common.sourceId)).toHaveLength(1);
    });

    it('a new favourite and a new alert are refused', async () => {
        const guest = await seedGuest();
        const first = await mergeOf(async () => undefined);
        const second = await mergeOf(async () => undefined);

        const favorite = await whileRetired(first, () => save(guest, first.sourceId));
        const alert = await whileRetired(second, () =>
            new AlertSubscriptionService(config).create(
                person(guest, PermissionEnum.USER_READ_ALL),
                {
                    accommodationId: second.sourceId
                } as never
            )
        );

        expect(favorite.error?.code).toBe('NOT_FOUND');
        expect(alert.error?.code).toBe('NOT_FOUND');
        const all = await readEverything([first.sourceId, second.sourceId]);
        expect(all['user_bookmarks.entity_id']).toEqual([]);
        expect(all['entity_favorite_activity.entity_id']).toEqual([]);
        expect(all['tourist_price_alerts.accommodation_id']).toEqual([]);
    });

    it('saving the one that stays finds the favourite that came from the origin', async () => {
        const guest = await seedGuest();
        let moved = '';
        const merge = await mergeOf(async ([, origin]) => {
            moved = await seedFavorite(guest, origin as string);
        });

        const { data } = await whileRetired(merge, () => save(guest, merge.targetId));

        expect(data?.id).toBe(moved);
        expect(await rowsOf('user_bookmarks', merge.targetId)).toHaveLength(1);
    });
});
