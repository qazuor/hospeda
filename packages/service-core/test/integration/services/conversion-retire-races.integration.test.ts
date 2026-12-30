/**
 * HOS-55 U13.11 — somebody writes to an origin from another connection while a merge retires it,
 * against PostgreSQL. Whoever waited finds the listing gone and leaves nothing in it. The export
 * link and the new connection are in
 * `apps/api/test/integration/listing-publication/apply-merge.integration.test.ts`.
 */
import { moderateText } from '@repo/content-moderation';
import {
    accommodationCalendarSync,
    accommodationFaqs,
    accommodationOccupancy,
    eq,
    touristPriceAlerts,
    userBookmarks
} from '@repo/db';
import { EntityTypeEnum, OccupancySourceEnum, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { disconnectCalendarConnection } from '../../../src/services/accommodation/accommodation.calendar-disconnect';
import {
    addOccupancy,
    batchToggleOccupancy,
    removeOccupancy,
    updateOccupancyEvent
} from '../../../src/services/accommodation/accommodation.occupancy';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { APPLY_CONVERSION_STEPS } from '../../../src/services/accommodation-conversion';
import { AccommodationReviewService } from '../../../src/services/accommodationReview/accommodationReview.service';
import { AlertSubscriptionService } from '../../../src/services/alert/alert-subscription.service';
import { ConversationService } from '../../../src/services/conversation/conversation.service';
import { UserBookmarkService } from '../../../src/services/userBookmark/userBookmark.service';
import { UserBookmarkCollectionService } from '../../../src/services/userBookmarkCollection/userBookmarkCollection.service';
import type { Actor, ServiceContext } from '../../../src/types';
import { withServiceTransaction } from '../../../src/utils/transaction';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    publishFor,
    seedGuest,
    stepsWith,
    untilSomebodyWaits,
    writer
} from './conversion-guests.helpers';
import { newGate } from './conversion-guests-races.helpers';
import {
    cleanRelated,
    mergeOf,
    readEverything,
    rowsOf,
    seedAlert,
    seedFavorite
} from './conversion-related.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

vi.mock('@repo/content-moderation', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    moderateText: vi.fn(async () => ({ score: 0 }))
}));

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

const review = (userId: string, accommodationId: string, ctx?: ServiceContext) =>
    new AccommodationReviewService(config).create(
        person(userId, PermissionEnum.ACCOMMODATION_REVIEW_CREATE),
        {
            accommodationId,
            userId,
            title: 'Linda estadía',
            content: 'Volveríamos',
            rating: {
                cleanliness: 5,
                hospitality: 5,
                services: 5,
                accuracy: 5,
                communication: 5,
                location: 5
            }
        } as never,
        ctx
    );

describe('while a merge retires an origin', () => {
    it('a new review waits, is told the listing does not exist, and leaves no row', async () => {
        const guest = await seedGuest();
        const merge = await mergeOf(async () => undefined);

        const { error } = await whileRetired(merge, () => review(guest, merge.sourceId));

        expect(error?.code).toBe('NOT_FOUND');
        expect(await rowsOf('accommodation_reviews', merge.sourceId)).toEqual([]);
        expect(await rowsOf('accommodation_reviews', merge.targetId)).toEqual([]);
    });

    it('a review whose text is still being moderated holds nothing, and is refused after', async () => {
        const guest = await seedGuest();
        const merge = await mergeOf(async () => undefined);
        const steps = await publishFor(merge, APPLY_CONVERSION_STEPS);
        const moderation = newGate();
        vi.mocked(moderateText).mockImplementationOnce(async () => {
            await moderation.pass();
            return { score: 0 } as never;
        });
        const asked = review(guest, merge.sourceId);
        await moderation.arrived;

        // It ends with the review half way: nobody waits for the remote service.
        expect((await merge.apply({ steps })).status).toBe('APPLIED');
        moderation.open();

        expect((await asked).error?.code).toBe('NOT_FOUND');
        expect(await rowsOf('accommodation_reviews', merge.sourceId)).toEqual([]);
    });

    it('a review that was being inserted first passes to the listing that stays', async () => {
        const guest = await seedGuest();
        const merge = await mergeOf(async () => undefined);
        const steps = await publishFor(merge, APPLY_CONVERSION_STEPS);
        const inserted = newGate();
        const inserting = withServiceTransaction(async (ctx) => {
            const written = await review(guest, merge.sourceId, ctx);
            await inserted.pass();
            return written;
        });
        await inserted.arrived;
        const applying = merge.apply({ steps });
        applying.catch(() => undefined);
        await untilSomebodyWaits().finally(inserted.open);

        const { data } = await inserting;
        await applying;

        expect(await rowsOf('accommodation_reviews', merge.sourceId)).toEqual([]);
        expect((await rowsOf('accommodation_reviews', merge.targetId)).map(({ id }) => id)).toEqual(
            [data?.id]
        );
    });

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

    it.each([
        [
            'one day',
            (actor: Actor, accommodationId: string) =>
                removeOccupancy({ actor, accommodationId, date: DAY })
        ],
        [
            'several days',
            (actor: Actor, accommodationId: string) =>
                batchToggleOccupancy({
                    actor,
                    input: { accommodationId, dates: [DAY], isBlocked: false }
                })
        ]
    ])('%s freed by its owner is refused, and stays taken where it went', async (_what, free) => {
        const guest = await seedGuest();
        const merge = await mergeOf(async ([, origin]) => {
            await getServiceTestDb()
                .insert(accommodationOccupancy)
                .values({
                    accommodationId: origin as string,
                    date: DAY,
                    source: OccupancySourceEnum.MANUAL,
                    createdById: guest
                });
        });
        const owner = person(merge.ownerId, PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE);

        await expect(
            whileRetired(merge, () => free(owner, merge.sourceId) as Promise<unknown>)
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });

        expect(await rowsOf('accommodation_occupancy', merge.targetId)).toHaveLength(1);
    });

    it.each([
        ['only', {}],
        ['with its days', { purgeFutureFrom: '2030-01-01' }]
    ])('a calendar disconnected (%s) is refused, and is still on where it went', async (_what, extra) => {
        const guest = await seedGuest();
        const merge = await mergeOf(async ([, origin]) => {
            await getServiceTestDb()
                .insert(accommodationCalendarSync)
                .values({
                    accommodationId: origin as string,
                    provider: OccupancySourceEnum.AIRBNB,
                    accessTokenCiphertext: 'secret',
                    accessTokenIv: 'iv',
                    accessTokenAuthTag: 'tag',
                    createdById: guest
                });
        });

        await expect(
            whileRetired(merge, () =>
                disconnectCalendarConnection({
                    accommodationId: merge.sourceId,
                    unitId: null,
                    provider: OccupancySourceEnum.AIRBNB,
                    logger: config.logger,
                    ...extra
                })
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });

        const connections = await rowsOf('accommodation_calendar_sync', merge.targetId);
        expect(connections.map((row) => row.is_active)).toEqual([true]);
    });

    it('a question or an amenity removed by its owner is refused', async () => {
        const ask = (accommodationId: string) =>
            getServiceTestDb()
                .insert(accommodationFaqs)
                .values({ accommodationId, question: '¿Hay cochera?', answer: 'Sí' })
                .returning({ id: accommodationFaqs.id });
        let faqId = '';
        // The two ask the same, so the one of the origin does not pass.
        const first = await mergeOf(async ([target, origin]) => {
            await ask(target as string);
            faqId = (await ask(origin as string))[0]?.id as string;
        });
        const second = await mergeOf(async () => undefined);
        const listings = new AccommodationService(config);
        const owner = (id: string) => person(id, PermissionEnum.ACCOMMODATION_UPDATE_OWN);

        const question = await whileRetired(first, () =>
            listings.removeFaq(owner(first.ownerId), {
                accommodationId: first.sourceId,
                faqId
            } as never)
        );
        const amenity = await whileRetired(second, () =>
            listings.update(owner(second.ownerId), second.sourceId, { amenityIds: [] } as never)
        );

        expect(question.error?.code).toBe('NOT_FOUND');
        expect(amenity.error?.code).toBe('NOT_FOUND');
        const [asked] = await rowsOf('accommodation_faqs', first.sourceId);
        expect(asked?.deleted_at).toBeNull();
    });

    it('a photo or an alert removed is removed where it went', async () => {
        const guest = await seedGuest();
        let alertId = '';
        const first = await mergeOf(async () => undefined);
        const second = await mergeOf(async ([, origin]) => {
            alertId = await seedAlert(guest, origin as string);
        });
        const [photo] = await rowsOf('accommodation_media', first.sourceId);

        const removed = await whileRetired(first, () =>
            new AccommodationService(config).removeMedia(
                person(first.ownerId, PermissionEnum.ACCOMMODATION_UPDATE_OWN),
                { accommodationId: first.sourceId, mediaId: photo?.id } as never
            )
        );
        const cancelled = await whileRetired(second, () =>
            new AlertSubscriptionService(config).softDelete(
                person(guest, PermissionEnum.USER_READ_ALL),
                alertId
            )
        );

        expect(removed.data).toEqual({ success: true });
        const photos = await rowsOf('accommodation_media', first.targetId);
        expect(photos.find(({ id }) => id === photo?.id)?.deleted_at).not.toBeNull();
        expect(cancelled.data).toEqual({ count: 1 });
        const [alert] = await rowsOf('tourist_price_alerts', second.targetId);
        expect(alert?.deleted_at).not.toBeNull();
    });

    it('a repeated favourite is not said to be removed: its person has the other one', async () => {
        const guest = await seedGuest();
        const actor = person(guest, PermissionEnum.USER_BOOKMARK_CREATE);
        let repeated = '';
        const prepare = async ([target, origin]: string[]) => {
            await seedFavorite(guest, target as string);
            repeated = await seedFavorite(guest, origin as string);
        };
        const first = await mergeOf(prepare);
        const removed = await whileRetired(first, () =>
            new UserBookmarkService(config).softDelete(actor, repeated)
        );
        const second = await mergeOf(prepare);
        const taken = await whileRetired(second, () =>
            new UserBookmarkCollectionService(config).removeBookmarkFromCollection(actor, {
                bookmarkId: repeated
            })
        );

        expect(removed.error?.code).toBe('NOT_FOUND');
        expect(taken.error?.code).toBe('NOT_FOUND');
        expect(await rowsOf('user_bookmarks', first.targetId)).toHaveLength(1);
    });

    it.each([
        ['favourite', 'related-records', seedFavorite, userBookmarks, 'user_bookmarks'],
        ['alert', 'alerts', seedAlert, touristPriceAlerts, 'tourist_price_alerts']
    ] as const)('the other %s passes when the one of the listing that stays was being removed', async (_what, name, seed, table, tableName) => {
        const db = getServiceTestDb();
        const guest = await seedGuest();
        const ids: string[] = [];
        const merge = await mergeOf(async (listings) => {
            for (const id of listings) ids.push(await seed(guest, id));
        });
        const removing = newGate();
        const removal = db.transaction(async (tx) => {
            await tx
                .update(table)
                .set({ deletedAt: new Date() })
                .where(eq(table.id, ids[0] as string));
            await removing.pass();
        });
        await removing.arrived;

        await merge.apply({
            steps: APPLY_CONVERSION_STEPS.map((step) =>
                step.name === name
                    ? {
                          name,
                          run: async (ctx) => {
                              const running = step.run(ctx);
                              running.catch(() => undefined);
                              await untilSomebodyWaits().finally(removing.open);
                              await removal;
                              await running;
                          }
                      }
                    : step
            )
        });

        const rows = await rowsOf(tableName, merge.targetId);
        expect(rows.filter((row) => row.deleted_at === null).map(({ id }) => id)).toEqual([ids[1]]);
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
