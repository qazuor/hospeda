import { render } from '@react-email/components';
import { describe, expect, it } from 'vitest';
import {
    DynamicBlockCards,
    groupCardIds,
    type NewsletterDynamicCard,
    type NewsletterResolvedBlock,
    truncateSummary
} from '../../src/templates/newsletter/dynamic-block-cards.js';

const card: NewsletterDynamicCard = {
    name: 'Casa & río',
    summary: 'A quiet stay',
    imageUrl: 'https://example.com/cover.jpg',
    url: 'https://example.com/es/alojamientos/casa/'
};
const block: NewsletterResolvedBlock = {
    blockKey: 'block-one',
    hidden: false,
    itemIds: ['second', 'first'],
    cards: { first: { es: { ...card, name: 'First' } }, second: { es: card } }
};

describe('DynamicBlockCards', () => {
    it('renders every selected card in itemIds order with cell-based styling', async () => {
        const html = await render(
            <DynamicBlockCards
                block={block}
                locale="es"
            />
        );
        expect(html.match(/data-newsletter-card=/g)).toHaveLength(2);
        expect(html.indexOf('Casa &amp; río')).toBeLessThan(html.indexOf('First'));
        expect(html).toContain('border:1px solid');
        expect(html).toContain('border-radius:8px');
        expect(html).toContain('class="hd-tint"');
        expect(html).toContain('width="160"');
        expect(html).toContain('https://example.com/cover.jpg');
        expect(html).not.toMatch(/display:(flex|grid)/);
    });

    it.each([
        ['es', 'Ver alojamiento'],
        ['en', 'View accommodation'],
        ['pt', 'Ver hospedagem']
    ] as const)('localizes the CTA in %s and falls back to Spanish card content', async (locale, cta) => {
        const html = await render(
            <DynamicBlockCards
                block={block}
                locale={locale}
            />
        );
        expect(html).toContain(cta);
        expect(html).toContain('Casa &amp; río');
    });

    it.each([
        ['POST', 'es', 'Leer nota'],
        ['POST', 'en', 'Read article'],
        ['POST', 'pt', 'Ler publicação'],
        ['EVENT', 'es', 'Ver evento'],
        ['EVENT', 'en', 'View event'],
        ['EVENT', 'pt', 'Ver evento'],
        ['PARTNER', 'es', 'Ver partner'],
        ['PARTNER', 'en', 'View partner'],
        ['PARTNER', 'pt', 'Ver parceiro']
    ] as const)('renders the %s CTA in %s', async (entityType, locale, cta) => {
        const html = await render(
            <DynamicBlockCards
                block={{ ...block, entityType, itemIds: ['first'] }}
                locale={locale}
            />
        );

        expect(html).toContain(`${cta} →`);
        expect(html).not.toContain('Ver alojamiento →');
    });

    it('uses translated content and falls back for empty translated fields', async () => {
        const translated = {
            ...block,
            itemIds: ['first'],
            cards: {
                first: { es: card, en: { ...card, name: '', summary: 'English summary' } }
            }
        };
        const html = await render(
            <DynamicBlockCards
                block={translated}
                locale="en"
            />
        );
        expect(html).toContain('Casa &amp; río');
        expect(html).toContain('English summary');
    });

    it.each([
        'http://example.com/a.jpg',
        'javascript:alert(1)',
        'data:image/png;base64,AA',
        '//example.com/a.jpg',
        'invalid',
        null
    ])('omits unsafe image %s and escapes text', async (imageUrl) => {
        const unsafe = {
            ...block,
            itemIds: ['first'],
            cards: {
                first: {
                    es: {
                        ...card,
                        imageUrl,
                        name: '<script>alert(1)</script>',
                        summary: '<b>Not HTML</b>',
                        url: 'javascript:alert(1)'
                    }
                }
            }
        };
        const html = await render(
            <DynamicBlockCards
                block={unsafe}
                locale="es"
            />
        );
        expect(html).not.toContain('<img');
        expect(html).not.toContain('<script>');
        expect(html).not.toContain('javascript:');
        expect(html).toContain('&lt;script&gt;');
        expect(html).toContain('&lt;b&gt;Not HTML&lt;/b&gt;');
    });

    it('renders a compact row: cover cell beside the text, a text link and no button', async () => {
        const html = await render(
            <DynamicBlockCards
                block={{ ...block, itemIds: ['first'] }}
                locale="es"
            />
        );
        expect(html.indexOf('https://example.com/cover.jpg')).toBeLessThan(html.indexOf('First'));
        expect(html).toContain('data-utm-content="dynamic-card"');
        expect(html).toContain('data-utm-content="dynamic-card-image"');
        expect(html).toContain('Ver alojamiento →');
        expect(html).not.toContain('hospeda-btn');
    });

    it('drops the cover cell entirely when there is no safe image', async () => {
        const html = await render(
            <DynamicBlockCards
                block={{
                    ...block,
                    itemIds: ['first'],
                    cards: { first: { es: { ...card, imageUrl: null } } }
                }}
                locale="es"
            />
        );
        expect(html).not.toContain('width="160"');
        expect(html).toContain('Ver alojamiento →');
    });

    it.each([
        ['keeps a short summary', 'A quiet stay', 'A quiet stay'],
        ['collapses whitespace', '  A   quiet\n stay ', 'A quiet stay']
    ])('truncateSummary %s', (_label, text, expected) => {
        expect(truncateSummary({ text })).toBe(expected);
    });

    it('truncateSummary cuts a long summary at a word boundary with an ellipsis', () => {
        const text = `${'palabra '.repeat(30)}final`;
        const result = truncateSummary({ text });
        expect(result.length).toBeLessThanOrEqual(111);
        expect(result.endsWith('palabra…')).toBe(true);
    });

    it('renders nothing for hidden or empty blocks', () => {
        expect(DynamicBlockCards({ block: { ...block, hidden: true }, locale: 'es' })).toBeNull();
        expect(DynamicBlockCards({ block: { ...block, itemIds: [] }, locale: 'es' })).toBeNull();
    });
});

describe('section grouping (HOS-2985)', () => {
    const section = (key: string, rank: number, title: string) => ({ key, rank, title });
    const cardIn = (name: string, sec?: ReturnType<typeof section>): NewsletterDynamicCard => ({
        ...card,
        name,
        ...(sec ? { section: sec } : {})
    });
    const venue = section('venue', 1, 'Para tus locales');
    const traveler = section('traveler', 7, 'Como viajero');
    const accommodation = section('accommodation', 0, 'Para tus alojamientos');

    it('orders groups by rank, keeps date order inside a group and titles each group once', async () => {
        const grouped: NewsletterResolvedBlock = {
            blockKey: 'news',
            hidden: false,
            // Incoming order is newest first: traveler, venue, traveler, accommodation.
            itemIds: ['t1', 'v1', 't2', 'a1'],
            cards: {
                t1: { es: cardIn('Viajero uno', traveler) },
                v1: { es: cardIn('Local uno', venue) },
                t2: { es: cardIn('Viajero dos', traveler) },
                a1: { es: cardIn('Alojamiento uno', accommodation) }
            }
        };

        const html = await render(
            <DynamicBlockCards
                block={grouped}
                locale="es"
            />
        );

        const order = ['Para tus alojamientos', 'Alojamiento uno', 'Para tus locales', 'Local uno']
            .concat(['Como viajero', 'Viajero uno', 'Viajero dos'])
            .map((text) => html.indexOf(text));
        expect(order.every((position) => position >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(html.match(/Como viajero/g)).toHaveLength(1);
        expect(html.match(/<h2/g)).toHaveLength(3);
    });

    it('renders no heading when the recipient has a single group', async () => {
        const single: NewsletterResolvedBlock = {
            blockKey: 'news',
            hidden: false,
            itemIds: ['t1', 't2'],
            cards: {
                t1: { es: cardIn('Viajero uno', traveler) },
                t2: { es: cardIn('Viajero dos', traveler) }
            }
        };

        const html = await render(
            <DynamicBlockCards
                block={single}
                locale="es"
            />
        );

        expect(html).not.toContain('Como viajero');
        expect(html).not.toContain('<h2');
        expect(html.match(/data-newsletter-card=/g)).toHaveLength(2);
    });

    it('does not group when any card carries no section (other newsletters are untouched)', () => {
        const mixed: NewsletterResolvedBlock = {
            blockKey: 'news',
            hidden: false,
            itemIds: ['a', 'b'],
            cards: { a: { es: cardIn('A', venue) }, b: { es: cardIn('B') } }
        };

        const result = groupCardIds({ block: mixed, locale: 'es' });

        expect(result.ids).toEqual(['a', 'b']);
        expect(result.headings.size).toBe(0);
    });

    it('uses the localized heading of the recipient locale', async () => {
        const localized: NewsletterResolvedBlock = {
            blockKey: 'news',
            hidden: false,
            itemIds: ['v1', 't1'],
            cards: {
                v1: {
                    es: cardIn('Local', venue),
                    en: cardIn('Venue', section('venue', 1, 'For your venues'))
                },
                t1: {
                    es: cardIn('Viajero', traveler),
                    en: cardIn('Traveler', section('traveler', 7, 'As a traveler'))
                }
            }
        };

        const html = await render(
            <DynamicBlockCards
                block={localized}
                locale="en"
            />
        );

        expect(html).toContain('For your venues');
        expect(html).toContain('As a traveler');
        expect(html).not.toContain('Para tus locales');
    });
});
