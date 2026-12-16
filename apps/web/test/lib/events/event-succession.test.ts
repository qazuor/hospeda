/**
 * HOS-3086 — the event detail page's succession decision and its 301.
 *
 * Pure functions over the public payload's `successor` (the last PUBLISHED
 * edition of the chain, resolved by the API). Everything is the real code the
 * page calls; only the site URL is fixed.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ getSiteUrl: () => 'https://hospeda.com.ar/' }));

import {
    decideEventSuccession,
    isSupersededEvent,
    readEventSuccessor,
    respondToEventSuccession
} from '@/lib/events/event-succession';

const SITE = 'https://hospeda.com.ar';
const ID_2027 = '00000000-0000-4000-8000-000000002027';
const ID_2028 = '00000000-0000-4000-8000-000000002028';
const SUCCESSOR = { id: ID_2028, slug: 'fiesta-2028' } as const;

function makeLocals(): App.Locals {
    return { cacheTags: new Set<string>() } as unknown as App.Locals;
}

function pastEvent(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: ID_2027,
        slug: 'fiesta-2027',
        name: 'Fiesta 2027',
        date: { start: '2027-02-01T00:00:00.000Z' },
        ...extra
    };
}

describe('decideEventSuccession', () => {
    it('renders a past event with no successor (the ordinary, indexable 200)', () => {
        // Act
        const decision = decideEventSuccession({ slug: 'fiesta-2027', successor: null });

        // Assert
        expect(decision).toEqual({ kind: 'render' });
    });

    it('redirects to a published successor', () => {
        // Act
        const decision = decideEventSuccession({ slug: 'fiesta-2027', successor: SUCCESSOR });

        // Assert
        expect(decision).toEqual({ kind: 'redirect', successor: SUCCESSOR });
    });

    it('never redirects a page to itself', () => {
        // Act
        const decision = decideEventSuccession({
            slug: 'fiesta-2028',
            successor: SUCCESSOR
        });

        // Assert
        expect(decision).toEqual({ kind: 'render' });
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

describe('respondToEventSuccession', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('answers 301 to /%s/eventos/<successor>/ in the same language', (locale) => {
        // Act
        const response = respondToEventSuccession({
            event: pastEvent({ successor: SUCCESSOR }),
            slug: 'fiesta-2027',
            locale,
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        // Assert
        expect(response?.status).toBe(301);
        expect(response?.headers.get('Location')).toBe(`${SITE}/${locale}/eventos/fiesta-2028/`);
    });

    it('keeps the query string and makes such a redirect private', () => {
        // Arrange
        const headers = new Headers();

        // Act
        const response = respondToEventSuccession({
            event: pastEvent({ successor: SUCCESSOR }),
            slug: 'fiesta-2027',
            locale: 'es',
            locals: makeLocals(),
            headers,
            search: '?utm_source=newsletter'
        });

        // Assert
        expect(response?.headers.get('Location')).toBe(
            `${SITE}/es/eventos/fiesta-2028/?utm_source=newsletter`
        );
        expect(response?.headers.get('Cache-Control')).toBe('private, no-cache');
    });

    it('tags the cached redirect with the old edition AND the successor', () => {
        // Arrange
        const locals = makeLocals();

        // Act
        const response = respondToEventSuccession({
            event: pastEvent({ successor: SUCCESSOR }),
            slug: 'fiesta-2027',
            locale: 'es',
            locals,
            headers: new Headers(),
            search: ''
        });

        // Assert
        expect(response?.headers.get('Cache-Control')).toMatch(/^public, s-maxage=/);
        const tags = [...(locals as unknown as { cacheTags: Set<string> }).cacheTags].join(' ');
        expect(tags).toContain('fiesta-2027');
        expect(tags).toContain(ID_2027);
        expect(tags).toContain('fiesta-2028');
        expect(tags).toContain(ID_2028);
    });

    it('answers null (render the 200) without a published successor', () => {
        // Act
        const response = respondToEventSuccession({
            event: pastEvent(),
            slug: 'fiesta-2027',
            locale: 'es',
            locals: makeLocals(),
            headers: new Headers(),
            search: ''
        });

        // Assert
        expect(response).toBeNull();
    });
});
