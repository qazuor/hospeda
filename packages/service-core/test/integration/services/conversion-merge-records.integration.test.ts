/**
 * HOS-55 U13.11 — the printed codes, favourites, alerts, promotions and reputation of the origins of
 * a merge, case by case, against PostgreSQL. Everything together is in
 * `conversion-merge.integration.test.ts`.
 */
import {
    accommodationModel,
    accommodations,
    entitySlugHistory,
    eq,
    qrCodes,
    sql,
    touristPriceAlerts,
    userBookmarkCollections,
    userBookmarks
} from '@repo/db';
import { SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import { seedListing } from './accommodation-conversion.helpers';
import { arrange, MERGE_STEPS, NOW, setListing } from './apply-conversion.helpers';
import { seedGuest } from './conversion-guests.helpers';
import {
    cleanRelated,
    mergeOf,
    rowsOf,
    seedAlert,
    seedFavorite,
    seedPromotion,
    seedQr,
    seedReputation,
    slugOf,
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

describe('the printed codes', () => {
    it('of one purpose open the listing that stays and none is turned off', async () => {
        const merge = await mergeOf(async ([target, first, second]) => {
            await seedQr(target as string, 'LISTING');
            await seedQr(first as string, 'LISTING');
            // Of a purpose the target does not have, in the two origins.
            await seedQr(first as string, 'BROCHURE', { createdAt: new Date('2026-01-01') });
            await seedQr(second as string, 'BROCHURE', { createdAt: new Date('2026-01-02') });
            await seedQr(second as string, null);
            await seedQr(second as string, null);
        }, 2);
        const [first, second] = merge.sourceIds as [string, string];
        const before = await getServiceTestDb().select().from(qrCodes).orderBy(qrCodes.id);

        await merge.apply({ steps: MERGE_STEPS });

        const after = await getServiceTestDb().select().from(qrCodes).orderBy(qrCodes.id);
        expect(
            after.map(({ slug, isActive, deletedAt }) => ({ slug, isActive, deletedAt }))
        ).toEqual(before.map(({ slug }) => ({ slug, isActive: true, deletedAt: null })));
        expect(new Set(after.map(({ targetUrl }) => targetUrl))).toEqual(
            new Set([urlOf(slugOf(merge.targetId))])
        );
        const of = (id: string) =>
            after
                .filter(({ entityId }) => entityId === id)
                .map(({ purpose }) => String(purpose))
                .sort();
        expect(of(merge.targetId)).toEqual(['BROCHURE', 'LISTING', 'null', 'null']);
        expect(of(first)).toEqual(['LISTING']);
        expect(of(second)).toEqual(['BROCHURE']);
    });

    it('with an older address change too, and one pointed elsewhere keeps its address', async () => {
        const elsewhere = 'https://hospeda.test/es/eventos/fiesta/';
        const merge = await mergeOf(async ([, origin]) => {
            await getServiceTestDb()
                .insert(entitySlugHistory)
                .values({
                    entityType: ACCOMMODATION,
                    entityId: origin as string,
                    oldSlug: `old-${origin?.slice(0, 8)}`
                });
            await seedQr(origin as string, 'LISTING', {
                targetUrl: urlOf(`old-${origin?.slice(0, 8)}`)
            });
            await seedQr(origin as string, 'BROCHURE', { targetUrl: elsewhere });
        });

        await merge.apply({ steps: MERGE_STEPS });

        const rows = await rowsOf('qr_codes', merge.targetId);
        expect(new Map(rows.map((row) => [row.purpose, row.target_url]))).toEqual(
            new Map([
                ['LISTING', urlOf(slugOf(merge.targetId))],
                ['BROCHURE', elsewhere]
            ])
        );
    });
});

describe('the favourites and the alerts of one person', () => {
    it('in the two origins only: the oldest of each stays', async () => {
        const person = await seedGuest();
        const kept = { favorite: '', alert: '' };
        const merge = await mergeOf(async ([, first, second]) => {
            await seedFavorite(person, first as string, 9);
            kept.favorite = await seedFavorite(person, second as string, 2);
            await seedAlert(person, first as string, { createdAt: new Date('2026-10-09') });
            kept.alert = await seedAlert(person, second as string, {
                createdAt: new Date('2026-10-02')
            });
        }, 2);

        await merge.apply({ steps: MERGE_STEPS });

        const favorites = await rowsOf('user_bookmarks', merge.targetId);
        expect(favorites.map(({ id }) => id)).toEqual([kept.favorite]);
        const alerts = await rowsOf('tourist_price_alerts', merge.targetId);
        expect(alerts.map(({ id }) => id)).toEqual([kept.alert]);
    });

    it('keeps what the person wrote in the repeated favourites, out of the snapshot', async () => {
        const db = getServiceTestDb();
        const person = await seedGuest();
        const [collection] = await db
            .insert(userBookmarkCollections)
            .values({ userId: person, name: 'Verano' })
            .returning({ id: userBookmarkCollections.id });
        const write = async (listingId: string | undefined, day: number, values: object) => {
            const id = await seedFavorite(person, listingId as string, day);
            await db.update(userBookmarks).set(values).where(eq(userBookmarks.id, id));
            return id;
        };
        let kept = '';
        const merge = await mergeOf(async ([target, first, second]) => {
            // The one that stays is the newest: it goes first anyway.
            kept = await write(target, 9, { description: 'Nota propia' });
            await write(second, 3, { name: 'Tercera', description: 'Nota tercera' });
            await write(first, 2, { description: 'Nota segunda', collectionId: collection?.id });
        }, 2);

        const { snapshot } = await merge.apply({ steps: MERGE_STEPS });

        expect(await rowsOf('user_bookmarks', merge.targetId)).toMatchObject([
            {
                id: kept,
                name: 'Tercera',
                description: 'Nota propia\n\nNota segunda\n\nNota tercera',
                collection_id: collection?.id
            }
        ]);
        expect(JSON.stringify(snapshot)).not.toMatch(/Nota (propia|segunda|tercera)|Tercera/);
    });

    it('takes the new base although the "From" price did not change', async () => {
        const person = await seedGuest();
        const own = await seedGuest();
        const merge = await mergeOf(async ([target, origin]) => {
            await seedAlert(person, origin as string);
            await seedAlert(own, target as string, { basePriceSnapshot: 123 });
        });
        const from = async () =>
            (await accommodationModel.findById(merge.targetId))?.price?.price as number;
        const before = await from();

        await merge.apply({ steps: MERGE_STEPS });

        expect(await from()).toBe(before);
        const alerts = await rowsOf('tourist_price_alerts', merge.targetId);
        expect(new Map(alerts.map((row) => [row.user_id, row.base_price_snapshot]))).toEqual(
            new Map([
                [person, before * 100],
                [own, 123]
            ])
        );
    });

    it('keeps the base when the listing that stays has no price', async () => {
        const person = await seedGuest();
        const merge = await mergeOf(async ([, origin]) => {
            await seedAlert(person, origin as string);
        });

        await merge.apply({
            steps: MERGE_STEPS.map((step) =>
                step.name === 'recompute'
                    ? {
                          name: step.name,
                          run: async ({ tx }) => {
                              await tx
                                  .update(accommodations)
                                  .set({ price: null })
                                  .where(eq(accommodations.id, merge.targetId));
                          }
                      }
                    : step
            )
        });

        const [alert] = await rowsOf('tourist_price_alerts', merge.targetId);
        expect(alert).toMatchObject({ user_id: person, base_price_snapshot: 77_700 });
    });

    it('alerts already removed stay where they were', async () => {
        const person = await seedGuest();
        const merge = await mergeOf(async ([, origin]) => {
            await seedAlert(person, origin as string, { deletedAt: NOW });
        });

        await merge.apply({ steps: MERGE_STEPS });

        expect(await rowsOf('tourist_price_alerts', merge.targetId)).toEqual([]);
        const [row] = await getServiceTestDb()
            .select({ base: touristPriceAlerts.basePriceSnapshot })
            .from(touristPriceAlerts)
            .where(eq(touristPriceAlerts.accommodationId, merge.sourceId));
        expect(row?.base).toBe(77_700);
    });
});

describe('the rest', () => {
    it('ends paused and future promotions, and not the ones of every listing', async () => {
        const merge = await mergeOf(async ([, origin]) => {
            const [listing] = await getServiceTestDb()
                .select({ ownerId: accommodations.ownerId })
                .from(accommodations)
                .where(eq(accommodations.id, origin as string));
            const ownerId = listing?.ownerId as string;
            const paused = { lifecycleState: 'INACTIVE', vipPausedAt: NOW } as const;
            await seedPromotion(ownerId, origin as string, paused);
            await seedPromotion(ownerId, origin as string, { lifecycleState: 'DRAFT' });
            await seedPromotion(ownerId, null);
        });

        await merge.apply({ steps: MERGE_STEPS });

        const { rows } = await getServiceTestDb().execute(sql`
            SELECT entity_id IS NULL AS "ofAll", lifecycle_state AS state, vip_paused_at AS paused
            FROM owner_promotions WHERE owner_id = ${merge.ownerId} ORDER BY 1`);
        expect(rows).toEqual([
            { ofAll: false, state: 'ARCHIVED', paused: null },
            { ofAll: false, state: 'ARCHIVED', paused: null },
            { ofAll: true, state: 'ACTIVE', paused: null }
        ]);
    });

    it('takes the reputation of a platform the owner had removed from the one that stays', async () => {
        const merge = await mergeOf(async ([target, origin]) => {
            const removed = await seedReputation(target as string, 'GOOGLE');
            await getServiceTestDb().execute(
                sql`UPDATE accommodation_external_listings SET deleted_at = now() WHERE id = ${removed}`
            );
            await seedReputation(origin as string, 'GOOGLE');
        });
        const [moved] = await rowsOf('accommodation_external_reputation', merge.sourceId);

        await merge.apply({ steps: MERGE_STEPS });

        const after = await rowsOf('accommodation_external_reputation', merge.targetId);
        expect(after.map(({ id }) => id)).toEqual([moved?.id]);
    });

    it('retires a published origin that shares its address with the one that stays', async () => {
        const exception = {
            locationExceptionAt: NOW,
            locationExceptionReason: 'Son dos'
        };
        const merge = await mergeOf(async () => undefined);
        const { rows } = await getServiceTestDb().execute(sql`
            SELECT location_key AS key FROM accommodations WHERE id = ${merge.targetId}`);
        const locationKey = (rows[0] as { key: string | null }).key ?? 'one-place';

        await merge.apply({
            steps: MERGE_STEPS.map((step) =>
                step.name === 'retire-sources'
                    ? {
                          name: step.name,
                          run: async (ctx) => {
                              for (const [id, extra] of [
                                  [merge.targetId, {}],
                                  [
                                      merge.sourceId,
                                      { ...exception, locationExceptionKey: locationKey }
                                  ]
                              ] as const) {
                                  await ctx.tx
                                      .update(accommodations)
                                      .set({
                                          locationKey,
                                          publicationStatus: 'PUBLISHED',
                                          ...extra
                                      })
                                      .where(eq(accommodations.id, id));
                              }
                              await step.run(ctx);
                          }
                      }
                    : step
            )
        });

        expect(await accommodationModel.findById(merge.sourceId)).toMatchObject({
            publicationStatus: 'PUBLISHED',
            deletedAt: NOW
        });
    });

    it('deleting a common listing still erases its favourites and nothing else', async () => {
        const { ownerId, targetId } = await arrange();
        const person = await seedGuest();
        const [listing] = await getServiceTestDb()
            .select({ destinationId: accommodations.destinationId })
            .from(accommodations)
            .where(eq(accommodations.id, targetId));
        const id = await seedListing(getServiceTestDb(), {
            ownerId,
            destinationId: listing?.destinationId as string
        });
        trackRelated([targetId, id]);
        await seedFavorite(person, id);
        await seedFavorite(person, targetId);
        await seedQr(id, 'LISTING');

        await setListing(id, { deletedAt: NOW });

        expect(await rowsOf('user_bookmarks', id)).toEqual([]);
        expect(await rowsOf('user_bookmarks', targetId)).toHaveLength(1);
        expect(await rowsOf('qr_codes', id)).toHaveLength(1);
        expect((await accommodationModel.findById(id))?.slug).toBe(slugOf(id));
    });
});
