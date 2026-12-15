import {
    destinations,
    entityViews,
    experienceMedia,
    experiences,
    venueMedia,
    venues
} from '@repo/db';
import {
    DynamicBlockConfigSchema,
    NewsletterDynamicEntityTypeEnum as Entity,
    PublicationStatusEnum as Status
} from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { DrizzleDynamicSource } from '../../../src/services/newsletter/dynamic/drizzle-dynamic-source.js';
import {
    closeServiceTestPool,
    seedExperience,
    seedVenue,
    withServiceTestTransaction
} from './helpers.js';

const now = new Date('2026-12-15T00:00:00Z');
const coverUrl = 'https://images.example.com/cover.jpg';

const cases = [
    {
        entityType: Entity.VENUE,
        path: 'comer-y-salir',
        table: venues,
        seed: async (tx: Parameters<typeof seedVenue>[0]) => {
            const { venueId: id, destinationId } = await seedVenue(tx);
            return { id, destinationId };
        },
        cover: async (tx: Parameters<typeof seedVenue>[0], id: string) => {
            await tx.insert(venueMedia).values({
                venueId: id,
                url: coverUrl,
                sortOrder: 0,
                isFeatured: true,
                moderationState: 'APPROVED'
            });
        }
    },
    {
        entityType: Entity.EXPERIENCE,
        path: 'experiencias',
        table: experiences,
        seed: async (tx: Parameters<typeof seedExperience>[0]) => {
            const { experienceId: id, destinationId } = await seedExperience(tx);
            return { id, destinationId };
        },
        cover: async (tx: Parameters<typeof seedExperience>[0], id: string) => {
            await tx.insert(experienceMedia).values({
                experienceId: id,
                url: coverUrl,
                sortOrder: 0,
                isFeatured: true,
                moderationState: 'APPROVED'
            });
        }
    }
] as const;

afterAll(closeServiceTestPool);

describe.each(cases)('real newsletter queries for $entityType', ({
    entityType,
    path,
    table,
    seed,
    cover
}) => {
    it('ranks only public rows and revalidates destination, coverage, reviews and strict featured membership', async () => {
        await withServiceTestTransaction(async (tx) => {
            const featured = await seed(tx);
            const recent = await seed(tx);
            const elsewhere = await seed(tx);
            const states = [
                { publicationStatus: Status.ARCHIVED },
                { publicationStatus: Status.UNPUBLISHED_BY_BILLING },
                { publicationStatus: Status.DRAFT },
                { publicationStatus: Status.PUBLISHED, deletedAt: now }
            ];
            const excluded: string[] = [];
            for (const state of states) {
                const { id } = await seed(tx);
                excluded.push(id);
                await tx
                    .update(table)
                    .set({
                        destinationId: featured.destinationId,
                        createdAt: now,
                        averageRating: 5,
                        reviewsCount: 10,
                        featuredByEntitlement: true,
                        ...state
                    })
                    .where(eq(table.id, id));
            }
            await tx
                .update(table)
                .set({
                    publicationStatus: Status.PUBLISHED,
                    featuredByEntitlement: true,
                    averageRating: 4.5,
                    reviewsCount: 4,
                    createdAt: new Date('2026-12-01')
                })
                .where(eq(table.id, featured.id));
            await tx
                .update(table)
                .set({
                    publicationStatus: Status.PUBLISHED,
                    destinationId: featured.destinationId,
                    createdAt: now,
                    averageRating: 5,
                    reviewsCount: 2
                })
                .where(eq(table.id, recent.id));
            await tx
                .update(table)
                .set({
                    publicationStatus: Status.PUBLISHED,
                    featuredByEntitlement: true,
                    createdAt: now
                })
                .where(eq(table.id, elsewhere.id));
            const view = { entityType, visitorHash: 'newsletter-listing-test', viewedAt: now };
            await tx
                .insert(entityViews)
                .values([
                    { ...view, entityId: featured.id },
                    { ...view, entityId: recent.id, viewedAt: new Date('2026-10-01') },
                    { ...view, entityId: recent.id, entityType: 'ACCOMMODATION' },
                    ...excluded.map((entityId) => ({ ...view, entityId }))
                ]);
            const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });
            const config = (source: string) =>
                DynamicBlockConfigSchema.parse({
                    blockKey: 'listing-block',
                    entityType,
                    source,
                    count: 12,
                    minItems: 1,
                    params: { destinationId: featured.destinationId },
                    ifBelowMin: 'skip_run',
                    excludeRecentEditions: 0,
                    fillWithRepeats: true
                });
            const fetch = (source: string, excludeIds: string[] = []) =>
                port.fetchCandidates({
                    block: config(source),
                    now,
                    limit: 12,
                    excludeIds
                });
            expect(await fetch('newest')).toEqual([recent.id, featured.id]);
            expect(await fetch('top_rated')).toEqual([featured.id]);
            expect(await fetch('most_viewed')).toEqual([featured.id]);
            expect(await fetch('featured')).toEqual([featured.id]);
            expect(await fetch('featured', [featured.id])).toEqual([]);
            const ids = [recent.id, ...excluded, elsewhere.id, featured.id];
            const revalidated = await port.revalidate({ block: config('featured'), now, ids });
            expect(revalidated.validIds).toEqual([featured.id]);
            expect(revalidated.dropped).toContainEqual({
                id: excluded[1],
                reason: 'not_published'
            });
            expect(revalidated.dropped).toContainEqual({ id: excluded[3], reason: 'deleted' });
            expect(revalidated.dropped).toContainEqual({
                id: elsewhere.id,
                reason: 'destination_mismatch'
            });

            await tx
                .update(destinations)
                .set({ name: 'Orilla', nameI18n: { es: 'Orilla', en: 'Riverside', pt: 'Margem' } })
                .where(eq(destinations.id, featured.destinationId));
            await tx
                .update(table)
                .set({
                    slug: `card-${featured.id}`,
                    name: 'Nombre',
                    nameI18n: { es: 'Nombre', en: 'Name', pt: '' }
                })
                .where(eq(table.id, featured.id));
            await cover(tx, featured.id);
            const cards = await port.loadCards({
                entityType,
                ids: [featured.id, ...excluded],
                locales: ['es', 'en', 'pt']
            });
            expect([...cards.keys()]).toEqual([featured.id]);
            expect(cards.get(featured.id)).toEqual({
                es: {
                    name: 'Nombre',
                    summary: 'Orilla · ★ 4,5/5',
                    imageUrl: coverUrl,
                    url: `https://example.com/es/${path}/card-${featured.id}/`
                },
                en: {
                    name: 'Name',
                    summary: 'Riverside · ★ 4.5/5',
                    imageUrl: coverUrl,
                    url: `https://example.com/en/${path}/card-${featured.id}/`
                },
                pt: {
                    name: 'Nombre',
                    summary: 'Margem · ★ 4,5/5',
                    imageUrl: coverUrl,
                    url: `https://example.com/pt/${path}/card-${featured.id}/`
                }
            });
        });
    });
});
