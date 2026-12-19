import { entityViews, eventMedia, events } from '@repo/db';
import {
    DynamicBlockConfigSchema,
    NewsletterDynamicEntityTypeEnum as Entity,
    EventDatePrecisionEnum,
    NewsletterDynamicSourceEnum as Source
} from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { DrizzleDynamicSource } from '../../../src/services/newsletter/dynamic/drizzle-dynamic-source.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedNewsletterEvent as seedEvent } from './newsletter-content.helpers.js';

const now = new Date('2026-12-19T12:00:00.000Z');
const coverUrl = 'https://images.example.com/event.jpg';

function config(source: Source, destinationId: string) {
    return DynamicBlockConfigSchema.parse({
        blockKey: 'event-block',
        entityType: Entity.EVENT,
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

describe('real newsletter EVENT queries', () => {
    it('selects upcoming events with an inclusive injected-clock boundary', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { destinationId } = await seedEvent(tx);
            const { destinationId: otherDestinationId } = await seedEvent(tx);
            const boundary = await seedEvent(tx);
            const soon = await seedEvent(tx);
            const later = await seedEvent(tx);
            const past = await seedEvent(tx);
            const elsewhere = await seedEvent(tx);
            const excluded: string[] = [];
            for (const state of [
                { deletedAt: now },
                { lifecycleState: 'ARCHIVED' as const },
                { visibility: 'PRIVATE' as const },
                { moderationState: 'PENDING' as const }
            ]) {
                const seeded = await seedEvent(tx);
                excluded.push(seeded.eventId);
                await tx
                    .update(events)
                    .set({
                        destinationId,
                        moderationState: 'APPROVED',
                        date: {
                            start: new Date(now.getTime() + 86_400_000),
                            precision: EventDatePrecisionEnum.EXACT
                        },
                        ...state
                    })
                    .where(eq(events.id, seeded.eventId));
            }
            const upcoming = [
                { seeded: boundary, start: now, slug: 'event-boundary' },
                { seeded: soon, start: new Date('2026-12-20T12:00:00.000Z'), slug: 'event-soon' },
                { seeded: later, start: new Date('2026-12-21T12:00:00.000Z'), slug: 'event-later' }
            ];
            for (const { seeded, start, slug } of upcoming) {
                await tx
                    .update(events)
                    .set({
                        destinationId,
                        moderationState: 'APPROVED',
                        date: { start, precision: EventDatePrecisionEnum.EXACT },
                        slug,
                        name: 'Evento',
                        summary: 'Resumen del evento',
                        nameI18n: { es: 'Evento', en: 'Event', pt: '' },
                        summaryI18n: { es: 'Resumen del evento', en: 'Event summary', pt: '' }
                    })
                    .where(eq(events.id, seeded.eventId));
            }
            await tx
                .update(events)
                .set({
                    destinationId,
                    moderationState: 'APPROVED',
                    date: {
                        start: new Date(now.getTime() - 1),
                        precision: EventDatePrecisionEnum.EXACT
                    }
                })
                .where(eq(events.id, past.eventId));
            await tx
                .update(events)
                .set({
                    destinationId: otherDestinationId,
                    moderationState: 'APPROVED',
                    date: {
                        start: new Date(now.getTime() + 86_400_000),
                        precision: EventDatePrecisionEnum.EXACT
                    }
                })
                .where(eq(events.id, elsewhere.eventId));
            await tx.insert(entityViews).values([
                {
                    entityType: 'EVENT',
                    entityId: soon.eventId,
                    visitorHash: 'event-soon-1',
                    viewedAt: now
                },
                {
                    entityType: 'EVENT',
                    entityId: soon.eventId,
                    visitorHash: 'event-soon-2',
                    viewedAt: now
                },
                {
                    entityType: 'EVENT',
                    entityId: later.eventId,
                    visitorHash: 'event-later',
                    viewedAt: now
                },
                {
                    entityType: 'EVENT',
                    entityId: past.eventId,
                    visitorHash: 'event-past',
                    viewedAt: now
                }
            ]);
            await tx.insert(eventMedia).values({
                eventId: soon.eventId,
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

            expect(await fetch(Source.NEWEST)).toEqual([
                boundary.eventId,
                soon.eventId,
                later.eventId
            ]);
            expect(await fetch(Source.NEWEST, [boundary.eventId], 1)).toEqual([soon.eventId]);
            expect(await fetch(Source.MOST_VIEWED)).toEqual([soon.eventId, later.eventId]);
            const revalidated = await port.revalidate({
                block: config(Source.NEWEST, destinationId),
                ids: [boundary.eventId, soon.eventId, past.eventId, ...excluded, elsewhere.eventId],
                now: new Date('2026-12-20T12:00:00.000Z')
            });
            expect(revalidated.validIds).toEqual([soon.eventId]);
            expect(revalidated.dropped).toContainEqual({
                id: boundary.eventId,
                reason: 'not_published'
            });
            expect(revalidated.dropped).toContainEqual({
                id: past.eventId,
                reason: 'not_published'
            });
            expect(revalidated.dropped).toContainEqual({
                id: elsewhere.eventId,
                reason: 'destination_mismatch'
            });

            const cards = await port.loadCards({
                entityType: Entity.EVENT,
                ids: [soon.eventId, past.eventId, ...excluded],
                locales: ['es', 'en', 'pt'],
                now
            });
            expect([...cards.keys()]).toEqual([soon.eventId]);
            const eventCard = cards.get(soon.eventId)?.en;
            expect(eventCard?.name).toBe('Event');
            expect(eventCard?.summary).toContain('Event summary');
            expect(eventCard?.summary).toContain('Seed Event Venue');
            expect(eventCard?.imageUrl).toBe(coverUrl);
            expect(eventCard?.url).toBe('https://example.com/en/eventos/event-soon/');
        });
    });
});
