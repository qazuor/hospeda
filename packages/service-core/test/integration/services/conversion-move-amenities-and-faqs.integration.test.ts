/**
 * HOS-55 U13.9 — what a merge adds of the amenities and questions of its origins, and that an error
 * in any of its steps leaves every row as it was, against PostgreSQL.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationFaqs,
    accommodationMedia,
    accommodationOccupancy,
    amenities,
    asc,
    inArray,
    rAccommodationAmenity,
    rAccommodationUnitGroupAmenity,
    sql
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { APPLY_CONVERSION_STEPS } from '../../../src/services/accommodation-conversion';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { ownerActor } from './accommodation-conversion.helpers';
import { arrange, cleanConversions } from './apply-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

let amenityIds: string[] = [];
afterEach(async () => {
    await cleanConversions();
    if (amenityIds.length > 0) {
        await getServiceTestDb().delete(amenities).where(inArray(amenities.id, amenityIds));
    }
    amenityIds = [];
});
afterAll(closeServiceTestPool);

const DECLARED = {
    isOptional: true,
    additionalCost: { price: 500, currency: 'ARS' } as never,
    additionalCostPercent: 10
};
const PROVIDERS = ['AIRBNB', 'BOOKING', 'GOOGLE_CALENDAR'] as const;

const rowsOf = async (ids: readonly string[]) => {
    const db = getServiceTestDb();
    const of = (table: { accommodationId: never }) => inArray(table.accommodationId, [...ids]);
    return {
        faqs: await db
            .select()
            .from(accommodationFaqs)
            .where(of(accommodationFaqs as never))
            .orderBy(asc(accommodationFaqs.displayOrder), asc(accommodationFaqs.id)),
        amenities: await db
            .select()
            .from(rAccommodationAmenity)
            .where(of(rAccommodationAmenity as never))
            .orderBy(
                asc(rAccommodationAmenity.accommodationId),
                asc(rAccommodationAmenity.amenityId)
            ),
        photos: await db
            .select()
            .from(accommodationMedia)
            .where(of(accommodationMedia as never))
            .orderBy(asc(accommodationMedia.id)),
        connections: await db
            .select()
            .from(accommodationCalendarSync)
            .where(of(accommodationCalendarSync as never))
            .orderBy(asc(accommodationCalendarSync.id)),
        exports: await db
            .select()
            .from(accommodationCalendarExport)
            .where(of(accommodationCalendarExport as never)),
        days: await db
            .select()
            .from(accommodationOccupancy)
            .where(of(accommodationOccupancy as never))
            .orderBy(asc(accommodationOccupancy.id))
    };
};

/**
 * Four amenities: one the target has, one of all that only the origins have, one that only the
 * first origin has, and one no plan brings. Each listing has a calendar of another provider, so the
 * old indexes take them together.
 */
async function world(charging: 'first' | 'second' = 'first') {
    const db = getServiceTestDb();
    const { ownerId } = await arrange();
    const rows = await db
        .insert(amenities)
        .values(
            [1, 2, 3].map(() => ({
                slug: `x-${crypto.randomUUID().slice(0, 8)}`,
                type: 'CLIMATE_CONTROL'
            })) as never
        )
        .returning({ id: amenities.id });
    amenityIds = rows.map(({ id }) => id);
    const [shared, ofAll, ofUnit] = amenityIds as [string, string, string];
    let listings: readonly string[] = [];
    const merge = await arrange({
        kind: 'MERGE',
        origins: 2,
        ownerId,
        prepare: async (ids) => {
            listings = ids;
            const [target, first, second] = ids as [string, string, string];
            await db.insert(rAccommodationAmenity).values([
                { accommodationId: target, amenityId: shared },
                { accommodationId: first, amenityId: shared, ...DECLARED },
                { accommodationId: first, amenityId: ofAll, ...(charging === 'first' && DECLARED) },
                {
                    accommodationId: second,
                    amenityId: ofAll,
                    ...(charging === 'second' && DECLARED)
                },
                { accommodationId: first, amenityId: ofUnit }
            ]);
            const faq = (
                accommodationId: string,
                question: string,
                displayOrder: number | null,
                deletedAt: Date | null = null
            ) => ({ accommodationId, question, answer: 'Sí', displayOrder, deletedAt });
            await db
                .insert(accommodationFaqs)
                .values([
                    faq(target, '¿Hay wifi?', 4),
                    faq(first, '  ¿HAY   wifi? ', 0),
                    faq(first, '¿Aceptan mascotas?', 1),
                    faq(first, '¿Sin orden?', null),
                    faq(first, '¿Borrada?', 2, new Date()),
                    faq(second, '¿aceptan  mascotas?', 0),
                    faq(second, '¿Hay pileta?', 1),
                    faq(second, '¿Borrada?', 2)
                ]);
            for (const [index, accommodationId] of ids.entries()) {
                const provider = PROVIDERS[index] ?? 'AIRBNB';
                await db.insert(accommodationCalendarSync).values({
                    accommodationId,
                    provider,
                    accessTokenCiphertext: 'secret',
                    accessTokenIv: 'iv',
                    accessTokenAuthTag: 'tag',
                    createdById: ownerId
                });
                await db.insert(accommodationOccupancy).values({
                    accommodationId,
                    date: '2030-02-10',
                    source: provider,
                    createdById: ownerId
                });
            }
            await db
                .insert(accommodationCalendarExport)
                .values({ accommodationId: first, ownerId, tokenDigest: crypto.randomUUID() });
        },
        choose: (plan) => ({
            ...plan,
            amenities: plan.amenities.map((amenity) =>
                amenity.amenityId === ofUnit
                    ? amenity
                    : { scope: 'ALL', amenityId: amenity.amenityId }
            )
        })
    });
    return { ...merge, listings, shared, ofAll, ofUnit };
}

describe('the amenities of the origins', () => {
    it.each([
        'first',
        'second'
    ] as const)('are added without repeating any, and the origins keep theirs: the %s charges', async (charging) => {
        const merge = await world(charging);
        const { targetId, shared, ofAll, ofUnit } = merge;
        const before = await rowsOf(merge.sourceIds);
        const own = await rowsOf([targetId]);

        await merge.apply();

        const after = (await rowsOf([targetId])).amenities;
        expect(after).toHaveLength(2);
        // The one it had is as it was; the new one has what the origin that charges declared of it.
        expect(after.find(({ amenityId }) => amenityId === shared)).toEqual(own.amenities[0]);
        expect(after.find(({ amenityId }) => amenityId === ofAll)).toMatchObject(DECLARED);
        const { groups } = (await merge.read()).conversion.plan as {
            groups: { id: string; sourceListingId: string }[];
        };
        expect(
            await getServiceTestDb()
                .select()
                .from(rAccommodationUnitGroupAmenity)
                .where(
                    inArray(
                        rAccommodationUnitGroupAmenity.unitGroupId,
                        groups.map(({ id }) => id)
                    )
                )
        ).toMatchObject([
            {
                amenityId: ofUnit,
                unitGroupId: groups.find(
                    ({ sourceListingId }) => sourceListingId === merge.sourceIds[0]
                )?.id
            }
        ]);
        expect((await rowsOf(merge.sourceIds)).amenities).toEqual(before.amenities);
    });
});

describe('the questions of the origins', () => {
    it('pass once each, whatever their case and spaces, after the ones it had', async () => {
        const merge = await world();
        const before = await rowsOf(merge.sourceIds);

        const { result, snapshot } = await merge.apply();

        const { faqs } = await rowsOf([merge.targetId]);
        expect(faqs.map(({ question, displayOrder }) => [question, displayOrder])).toEqual([
            ['¿Hay wifi?', 4],
            ['¿Aceptan mascotas?', 5],
            ['¿Sin orden?', 6],
            ['¿Hay pileta?', 7],
            ['¿Borrada?', 8]
        ]);
        expect(result).toMatchObject({ faqs: 4 });
        // The repeated ones and the deleted one stay in the listing that is replaced.
        expect((await rowsOf(merge.sourceIds)).faqs.map(({ question }) => question).sort()).toEqual(
            ['  ¿HAY   wifi? ', '¿Borrada?', '¿aceptan  mascotas?'].sort()
        );
        // The order they had is only in the copy.
        const { moved } = snapshot as {
            moved: { faqs: { id: string; displayOrder: number | null }[] };
        };
        for (const { id, displayOrder } of before.faqs.filter(({ deletedAt }) => !deletedAt)) {
            expect(moved.faqs).toContainEqual({ id, displayOrder });
        }
    });
});

describe('an owner who edits a question of an origin while it is merged', () => {
    it('waits, and is told it is not there instead of bringing it back', async () => {
        const merge = await world();
        const { faqs } = await rowsOf([merge.sourceIds[0] as string]);
        const faq = faqs.find(({ question }) => question === '¿Aceptan mascotas?');
        const actor = {
            ...ownerActor(merge.ownerId),
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
        };
        let edit: Promise<{ error?: { code: string } }> | undefined;
        await merge.apply({
            steps: APPLY_CONVERSION_STEPS.map((step) =>
                step.name === 'amenities-and-faqs'
                    ? {
                          name: step.name,
                          run: async (ctx) => {
                              edit = new AccommodationService({
                                  logger: createLoggerMock()
                              }).updateFaq(actor, {
                                  accommodationId: merge.sourceIds[0] as never,
                                  faqId: faq?.id as never,
                                  faq: { answer: 'No, no se aceptan.' } as never
                              });
                              await expect
                                  .poll(
                                      async () => {
                                          const { rows } = await getServiceTestDb().execute(
                                              sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                                                  WHERE datname = current_database() AND wait_event_type = 'Lock'`
                                          );
                                          return (rows[0] as { n: number }).n;
                                      },
                                      { timeout: 10_000 }
                                  )
                                  .toBe(1);
                              await step.run(ctx);
                          }
                      }
                    : step
            )
        });

        expect((await edit)?.error?.code).toBe('NOT_FOUND');
        const after = (await rowsOf([merge.targetId])).faqs;
        expect(after.find(({ id }) => id === faq?.id)).toMatchObject({ answer: 'Sí' });
    });
});

describe('all or nothing', () => {
    it.each([
        'calendars',
        'media',
        'amenities-and-faqs'
    ])('an error after `%s` leaves every row as it was', async (failing) => {
        const merge = await world();
        const before = await rowsOf(merge.listings);
        const state = await merge.read();
        let changed = false;
        await expect(
            merge.apply({
                steps: APPLY_CONVERSION_STEPS.map((step) =>
                    step.name === failing
                        ? {
                              name: step.name,
                              run: async (ctx) => {
                                  await step.run(ctx);
                                  changed = true;
                                  throw new Error(`Injected in ${failing}`);
                              }
                          }
                        : step
                )
            })
        ).rejects.toThrow(`Injected in ${failing}`);
        expect(changed).toBe(true);
        expect(await rowsOf(merge.listings)).toEqual(before);
        expect(await merge.read()).toEqual(state);
    });
});
