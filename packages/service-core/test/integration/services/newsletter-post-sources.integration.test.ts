import { entityViews, postMedia, posts } from '@repo/db';
import {
    DynamicBlockConfigSchema,
    NewsletterDynamicEntityTypeEnum as Entity,
    NewsletterDynamicSourceEnum as Source
} from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { DrizzleDynamicSource } from '../../../src/services/newsletter/dynamic/drizzle-dynamic-source.js';
import { closeServiceTestPool, seedPost, withServiceTestTransaction } from './helpers.js';
import { seedNewsletterEvent as seedEvent } from './newsletter-content.helpers.js';

const now = new Date('2026-12-19T12:00:00.000Z');
const coverUrl = 'https://images.example.com/post.jpg';

function config(source: Source, destinationId: string) {
    return DynamicBlockConfigSchema.parse({
        blockKey: 'post-block',
        entityType: Entity.POST,
        source,
        count: 12,
        params: { destinationId, windowDays: 30 },
        minItems: 1,
        ifBelowMin: 'skip_run',
        excludeRecentEditions: 0,
        fillWithRepeats: false
    });
}

afterAll(closeServiceTestPool);

describe('real newsletter POST queries', () => {
    it('shares public eligibility between sources, revalidation and cards', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { destinationId } = await seedEvent(tx);
            const { destinationId: otherDestinationId } = await seedEvent(tx);
            const newest = await seedPost(tx);
            const oldest = await seedPost(tx);
            const elsewhere = await seedPost(tx);
            const ineligible = [
                { deletedAt: now },
                { lifecycleState: 'ARCHIVED' as const },
                { visibility: 'PRIVATE' as const },
                { moderationState: 'PENDING' as const }
            ];
            const excluded: string[] = [];
            for (const state of ineligible) {
                const seeded = await seedPost(tx);
                excluded.push(seeded.postId);
                await tx
                    .update(posts)
                    .set({
                        relatedDestinationId: destinationId,
                        moderationState: 'APPROVED',
                        publishedAt: now,
                        ...state
                    })
                    .where(eq(posts.id, seeded.postId));
            }
            await tx
                .update(posts)
                .set({
                    relatedDestinationId: destinationId,
                    moderationState: 'APPROVED',
                    publishedAt: new Date('2026-12-18T12:00:00.000Z'),
                    slug: 'newsletter-post',
                    title: 'Nota nueva',
                    summary: 'Resumen',
                    titleI18n: { es: 'Nota nueva', en: '', pt: 'Nota PT' },
                    summaryI18n: { es: 'Resumen', en: 'English summary', pt: '' }
                })
                .where(eq(posts.id, newest.postId));
            await tx
                .update(posts)
                .set({
                    relatedDestinationId: destinationId,
                    moderationState: 'APPROVED',
                    publishedAt: new Date('2026-12-17T12:00:00.000Z')
                })
                .where(eq(posts.id, oldest.postId));
            await tx
                .update(posts)
                .set({
                    relatedDestinationId: otherDestinationId,
                    moderationState: 'APPROVED',
                    publishedAt: now
                })
                .where(eq(posts.id, elsewhere.postId));
            await tx.insert(entityViews).values([
                {
                    entityType: 'POST',
                    entityId: newest.postId,
                    visitorHash: 'post-new-1',
                    viewedAt: now
                },
                {
                    entityType: 'POST',
                    entityId: newest.postId,
                    visitorHash: 'post-new-2',
                    viewedAt: now
                },
                {
                    entityType: 'POST',
                    entityId: oldest.postId,
                    visitorHash: 'post-old',
                    viewedAt: new Date('2026-10-01T00:00:00.000Z')
                },
                ...excluded.map((entityId, index) => ({
                    entityType: 'POST' as const,
                    entityId,
                    visitorHash: `post-excluded-${index}`,
                    viewedAt: now
                }))
            ]);
            await tx.insert(postMedia).values({
                postId: newest.postId,
                url: coverUrl,
                sortOrder: 0,
                isFeatured: true,
                moderationState: 'APPROVED'
            });
            const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });
            const fetch = (source: Source, excludeIds: string[] = [], limit = 12) =>
                port.fetchCandidates({
                    block: config(source, destinationId),
                    now,
                    excludeIds,
                    limit
                });

            expect(await fetch(Source.NEWEST)).toEqual([newest.postId, oldest.postId]);
            expect(await fetch(Source.NEWEST, [newest.postId], 1)).toEqual([oldest.postId]);
            expect(await fetch(Source.MOST_VIEWED)).toEqual([newest.postId]);
            const revalidated = await port.revalidate({
                block: config(Source.NEWEST, destinationId),
                ids: [newest.postId, ...excluded, elsewhere.postId, crypto.randomUUID()],
                now
            });
            expect(revalidated.validIds).toEqual([newest.postId]);
            expect(revalidated.dropped).toContainEqual({ id: excluded[0], reason: 'deleted' });
            expect(revalidated.dropped).toContainEqual({
                id: excluded[1],
                reason: 'not_published'
            });
            expect(revalidated.dropped).toContainEqual({
                id: elsewhere.postId,
                reason: 'destination_mismatch'
            });

            const cards = await port.loadCards({
                entityType: Entity.POST,
                ids: [newest.postId, ...excluded],
                locales: ['es', 'en', 'pt']
            });
            expect([...cards.keys()]).toEqual([newest.postId]);
            expect(cards.get(newest.postId)?.en).toEqual({
                name: 'Nota nueva',
                summary: 'English summary',
                imageUrl: coverUrl,
                url: 'https://example.com/en/publicaciones/newsletter-post/'
            });
            expect(cards.get(newest.postId)?.pt?.name).toBe('Nota PT');
            expect(cards.get(newest.postId)?.pt?.summary).toBe('Resumen');
        });
    });

    it('mirrors the public site for expired and date-missing public posts', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { destinationId } = await seedEvent(tx);
            const expired = await seedPost(tx);
            const missingDate = await seedPost(tx);
            await tx
                .update(posts)
                .set({
                    relatedDestinationId: destinationId,
                    moderationState: 'APPROVED',
                    publishedAt: new Date('2026-12-01T00:00:00.000Z'),
                    expiresAt: new Date('2026-12-02T00:00:00.000Z')
                })
                .where(eq(posts.id, expired.postId));
            await tx
                .update(posts)
                .set({ relatedDestinationId: destinationId, moderationState: 'APPROVED' })
                .where(eq(posts.id, missingDate.postId));
            const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

            expect(
                await port.fetchCandidates({
                    block: config(Source.NEWEST, destinationId),
                    now,
                    excludeIds: [],
                    limit: 12
                })
            ).toEqual([expired.postId, missingDate.postId]);
            expect(
                await port.revalidate({
                    block: config(Source.NEWEST, destinationId),
                    ids: [expired.postId, missingDate.postId],
                    now
                })
            ).toEqual({ validIds: [expired.postId, missingDate.postId], dropped: [] });
        });
    });
});
