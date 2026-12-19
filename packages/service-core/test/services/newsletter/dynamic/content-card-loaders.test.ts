import { NewsletterDynamicEntityTypeEnum as Entity, EventDatePrecisionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { DrizzleDynamicSource } from '../../../../src/services/newsletter/dynamic/drizzle-dynamic-source.js';
import { createMockDrizzleTx } from './mock-drizzle.js';

const now = new Date('2026-12-19T12:00:00.000Z');
const eventStart = new Date('2026-12-20T15:00:00.000Z');

describe('content card loaders', () => {
    it('loads POST cards with locale fallback, absolute URLs and HTTPS-only covers', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'post-1',
                    slug: 'nota-uno',
                    title: 'Título',
                    summary: 'Resumen',
                    titleI18n: { es: 'Título', en: '', pt: 'Título PT' },
                    summaryI18n: { es: 'Resumen', en: 'English summary' }
                },
                {
                    id: 'post-2',
                    slug: 'nota-dos',
                    title: 'Otra nota',
                    summary: 'Otro resumen',
                    titleI18n: null,
                    summaryI18n: null
                }
            ],
            [
                { postId: 'post-1', url: 'https://images.example.com/post.jpg' },
                { postId: 'post-2', url: 'http://images.example.com/unsafe.jpg' }
            ]
        ]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

        const cards = await port.loadCards({
            entityType: Entity.POST,
            ids: ['post-1', 'post-2'],
            locales: ['es', 'en', 'pt']
        });

        expect(cards.get('post-1')).toEqual({
            es: {
                name: 'Título',
                summary: 'Resumen',
                imageUrl: 'https://images.example.com/post.jpg',
                url: 'https://example.com/es/publicaciones/nota-uno/'
            },
            en: {
                name: 'Título',
                summary: 'English summary',
                imageUrl: 'https://images.example.com/post.jpg',
                url: 'https://example.com/en/publicaciones/nota-uno/'
            },
            pt: {
                name: 'Título PT',
                summary: 'Resumen',
                imageUrl: 'https://images.example.com/post.jpg',
                url: 'https://example.com/pt/publicaciones/nota-uno/'
            }
        });
        expect(cards.get('post-2')?.es?.imageUrl).toBeNull();
    });

    it('loads EVENT cards with localized dates, location, summary and public URLs', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'event-1',
                    slug: 'evento-uno',
                    name: 'Evento',
                    summary: 'Resumen del evento',
                    nameI18n: { es: 'Evento', en: 'Event', pt: '' },
                    summaryI18n: { es: 'Resumen del evento', en: 'Event summary' },
                    date: { start: eventStart, precision: EventDatePrecisionEnum.EXACT },
                    locationName: 'Anfiteatro',
                    destination: 'Concepción',
                    destinationI18n: { es: 'Concepción', en: 'Concepcion' }
                }
            ],
            [{ eventId: 'event-1', url: 'https://images.example.com/event.jpg' }]
        ]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

        const cards = await port.loadCards({
            entityType: Entity.EVENT,
            ids: ['event-1'],
            locales: ['es', 'en', 'pt'],
            now
        });

        for (const locale of ['es', 'en', 'pt'] as const) {
            const intlLocale = { es: 'es-AR', en: 'en-US', pt: 'pt-BR' }[locale];
            const date = new Intl.DateTimeFormat(intlLocale, {
                dateStyle: 'medium',
                timeZone: 'UTC'
            }).format(eventStart);
            const card = cards.get('event-1')?.[locale];
            expect(card?.summary.startsWith(`${date} · Anfiteatro · `)).toBe(true);
            expect(card?.imageUrl).toBe('https://images.example.com/event.jpg');
            expect(card?.url).toBe(`https://example.com/${locale}/eventos/evento-uno/`);
        }
        expect(cards.get('event-1')?.en?.name).toBe('Event');
        expect(cards.get('event-1')?.en?.summary.endsWith('Event summary')).toBe(true);
        expect(cards.get('event-1')?.pt?.name).toBe('Evento');
        expect(cards.get('event-1')?.pt?.summary.endsWith('Resumen del evento')).toBe(true);
    });

    it('formats MONTH events without exposing the placeholder day', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'month-event',
                    slug: 'month-event',
                    name: 'Month Event',
                    summary: 'Month summary',
                    nameI18n: null,
                    summaryI18n: null,
                    date: { start: eventStart, precision: EventDatePrecisionEnum.MONTH },
                    locationName: null,
                    destination: null,
                    destinationI18n: null
                }
            ],
            []
        ]);
        const port = new DrizzleDynamicSource({ siteUrl: 'https://example.com', ctx: { tx } });

        const cards = await port.loadCards({
            entityType: Entity.EVENT,
            ids: ['month-event'],
            locales: ['en'],
            now
        });

        expect(cards.get('month-event')?.en?.summary).toBe('December 2026 · Month summary');
    });

    it('loads only gold PARTNER cards and rejects non-HTTPS logos', async () => {
        const { tx } = createMockDrizzleTx([
            [
                {
                    id: 'gold',
                    ownerUserId: 'gold-owner',
                    slug: 'gold-partner',
                    name: 'Gold Partner',
                    description: 'Gold description',
                    logoUrl: 'https://images.example.com/logo.png'
                },
                {
                    id: 'unsafe',
                    ownerUserId: 'unsafe-owner',
                    slug: 'unsafe-partner',
                    name: 'Unsafe Logo',
                    description: null,
                    logoUrl: 'http://images.example.com/logo.png'
                },
                {
                    id: 'silver',
                    ownerUserId: 'silver-owner',
                    slug: 'silver-partner',
                    name: 'Silver Partner',
                    description: 'Silver description',
                    logoUrl: 'https://images.example.com/silver.png'
                }
            ]
        ]);
        const port = new DrizzleDynamicSource({
            siteUrl: 'https://example.com',
            ctx: { tx },
            partnerPresence: {
                goldOwnerIds: async () => new Set(['gold-owner', 'unsafe-owner'])
            }
        });

        const cards = await port.loadCards({
            entityType: Entity.PARTNER,
            ids: ['gold', 'unsafe', 'silver'],
            locales: ['es', 'en', 'pt']
        });

        expect([...cards.keys()]).toEqual(['gold', 'unsafe']);
        expect(cards.get('gold')?.en).toEqual({
            name: 'Gold Partner',
            summary: 'Gold description',
            imageUrl: 'https://images.example.com/logo.png',
            url: 'https://example.com/en/partners/gold-partner/'
        });
        expect(cards.get('unsafe')?.es?.imageUrl).toBeNull();
        expect(cards.get('unsafe')?.es?.summary).toBe('');
    });
});
