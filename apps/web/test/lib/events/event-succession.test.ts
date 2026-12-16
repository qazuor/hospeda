/**
 * HOS-3086 — the event detail page's response decision and its 301.
 *
 * `decideEventDetailResponse` is the function `eventos/[slug].astro` uses
 * verbatim (pinned by `test/pages/event-succession-wiring.test.ts`), so these
 * literal assertions are the page's behaviour: status, real content, robots.
 * Everything is real code; only the site URL is fixed.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/env')>()),
    getSiteUrl: () => 'https://hospeda.com.ar/'
}));

import {
    decideEventDetailResponse,
    isSupersededEvent,
    readEventSuccessor,
    redirectToEventSuccessor
} from '@/lib/events/event-succession';
import type { SupportedLocale } from '@/lib/i18n';
import { resolveEntityTranslationSeo } from '@/lib/seo/translation-indexability';
import { EVENT_TRANSLATED, EVENT_UNTRANSLATED } from '../../fixtures/translation-payloads';

const SITE = 'https://hospeda.com.ar';
const ID_2025 = '00000000-0000-4000-8000-000000002025';
const ID_2026 = '00000000-0000-4000-8000-000000002026';
const SUCCESSOR = { id: ID_2026, slug: 'fiesta-de-la-playa-2026' } as const;

function makeLocals(): App.Locals {
    return { cacheTags: new Set<string>() } as unknown as App.Locals;
}

/** A translated event that took place in 2025: long past. */
function pastEvent(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        ...EVENT_TRANSLATED,
        id: ID_2025,
        slug: 'fiesta-de-la-playa-2025',
        category: 'FESTIVAL',
        date: { start: '2025-02-01T20:00:00.000Z', end: '2025-02-03T23:00:00.000Z' },
        ...extra
    };
}

/** Exactly what the page runs: the HOS-3081 call, then the decision. */
function decide(event: Record<string, unknown>, locale: SupportedLocale = 'es') {
    const slug = String(event.slug);
    const translation = resolveEntityTranslationSeo({ entity: event, locale, kind: 'event' });
    return decideEventDetailResponse({ event, slug, locale, translation });
}

describe('decideEventDetailResponse — the page response (HOS-3086)', () => {
    it('a past event with no successor is a full, indexable 200', () => {
        // Act
        const detail = decide(pastEvent());

        // Assert
        expect(detail.kind).toBe('render');
        if (detail.kind !== 'render') return;
        expect(detail.status).toBe(200);
        expect(detail.robots).toBe('index');
        expect(detail.event.id).toBe(ID_2025);
        expect(detail.event.name).toBe('Fiesta de la Playa');
        expect(detail.event.summary).toBe('Música en vivo en la playa.');
        expect(detail.event.description).toContain('Tres días de música y gastronomía');
        expect(detail.event.isPast).toBe(true);
    });

    it('answers 301 once the successor is published', () => {
        // Act
        const detail = decide(pastEvent({ successor: SUCCESSOR }));

        // Assert
        expect(detail).toEqual({ kind: 'redirect', successor: SUCCESSOR });
    });

    it('goes back to the full 200 when the successor is unpublished again', () => {
        // Arrange: the API omits `successor` once the edition stops being published.
        const published = decide(pastEvent({ successor: SUCCESSOR }));

        // Act
        const unpublished = decide(pastEvent());

        // Assert
        expect(published.kind).toBe('redirect');
        expect(unpublished.kind).toBe('render');
        if (unpublished.kind !== 'render') return;
        expect(unpublished.status).toBe(200);
        expect(unpublished.robots).toBe('index');
        expect(unpublished.event.name).toBe('Fiesta de la Playa');
    });

    it('keeps the HOS-3081 noindex on an untranslated /en/ page', () => {
        // Arrange
        const event = {
            ...EVENT_UNTRANSLATED,
            id: ID_2025,
            date: { start: '2025-02-01T20:00:00.000Z' }
        };

        // Act
        const en = decide(event, 'en');
        const es = decide(event, 'es');

        // Assert
        expect(en.kind === 'render' && en.status).toBe(200);
        expect(en.kind === 'render' && en.robots).toBe('noindex');
        expect(es.kind === 'render' && es.robots).toBe('index');
    });

    it('serves a translated /en/ page indexable, in English', () => {
        // Act
        const detail = decide(pastEvent(), 'en');

        // Assert
        expect(detail.kind === 'render' && detail.robots).toBe('index');
        expect(detail.kind === 'render' && detail.event.name).toBe('Beach Festival');
    });

    it('never redirects a page to itself', () => {
        // Act
        const detail = decide(
            pastEvent({ slug: SUCCESSOR.slug, successor: SUCCESSOR, id: ID_2026 })
        );

        // Assert
        expect(detail.kind).toBe('render');
    });
});

describe('readEventSuccessor / isSupersededEvent', () => {
    it('reads a well-formed successor', () => {
        // Act + Assert
        expect(readEventSuccessor({ event: pastEvent({ successor: SUCCESSOR }) })).toEqual(
            SUCCESSOR
        );
        expect(isSupersededEvent({ event: pastEvent({ successor: SUCCESSOR }) })).toBe(true);
    });

    it.each([
        ['absent', pastEvent()],
        ['null', pastEvent({ successor: null })],
        ['malformed', pastEvent({ successor: { slug: 'fiesta-2028' } })]
    ])('treats a %s successor as none', (_label, event) => {
        // Act + Assert
        expect(readEventSuccessor({ event })).toBeNull();
        expect(isSupersededEvent({ event })).toBe(false);
    });
});

describe('redirectToEventSuccessor', () => {
    const redirect = (overrides: { locale?: SupportedLocale; search?: string } = {}) => {
        const locals = makeLocals();
        const response = redirectToEventSuccessor({
            event: pastEvent({ successor: SUCCESSOR }),
            successor: SUCCESSOR,
            slug: 'fiesta-de-la-playa-2025',
            locale: overrides.locale ?? 'es',
            locals,
            headers: new Headers(),
            search: overrides.search ?? ''
        });
        return { response, locals };
    };

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('answers 301 to /%s/eventos/<successor>/ in the same language', (locale) => {
        // Act
        const { response } = redirect({ locale });

        // Assert
        expect(response.status).toBe(301);
        expect(response.headers.get('Location')).toBe(
            `${SITE}/${locale}/eventos/fiesta-de-la-playa-2026/`
        );
    });

    it('keeps the query string and makes such a redirect private', () => {
        // Act
        const { response } = redirect({ search: '?utm_source=newsletter' });

        // Assert
        expect(response.headers.get('Location')).toBe(
            `${SITE}/es/eventos/fiesta-de-la-playa-2026/?utm_source=newsletter`
        );
        expect(response.headers.get('Cache-Control')).toBe('private, no-cache');
    });

    it('tags the cached redirect with the old edition AND the successor', () => {
        // Act
        const { response, locals } = redirect();

        // Assert
        expect(response.headers.get('Cache-Control')).toMatch(/^public, s-maxage=/);
        const tags = [...(locals as unknown as { cacheTags: Set<string> }).cacheTags].join(' ');
        expect(tags).toContain('fiesta-de-la-playa-2025');
        expect(tags).toContain(ID_2025);
        expect(tags).toContain('fiesta-de-la-playa-2026');
        expect(tags).toContain(ID_2026);
    });
});
