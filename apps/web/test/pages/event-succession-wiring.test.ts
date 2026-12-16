/**
 * @file event-succession-wiring.test.ts
 * @description HOS-3086 — the event detail page uses `decideEventDetailResponse`
 * verbatim: what it renders, with which status, and the 301.
 *
 * `.astro` frontmatter cannot render in Vitest, so the behaviour is tested on
 * the pure function (`test/lib/events/event-succession.test.ts`, literal
 * status / content / robots) and this file pins that the page does nothing
 * but follow it: one exact block, in order, and every rendered value comes
 * from the decision (the pattern of `retired-slug-redirect-wiring.test.ts`).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/eventos/[slug].astro'),
    'utf8'
);

/** The exact decision block, from the HOS-3081 call to the destructuring. */
const BLOCK = [
    "const translation = resolveEntityTranslationSeo({ entity: rawEvent, locale, kind: 'event' });",
    'const detail = decideEventDetailResponse({ event: rawEvent, slug, locale, translation });',
    "if (detail.kind === 'redirect') return redirectToEventSuccessor({",
    '\tevent: rawEvent,',
    '\tsuccessor: detail.successor,',
    '\tslug,',
    '\tlocale,',
    '\tlocals: Astro.locals,',
    '\theaders: Astro.response.headers,',
    '\tsearch: Astro.url.search',
    '});',
    'Astro.response.status = detail.status;',
    'const { event } = detail;'
].join('\n');

describe('event detail page follows decideEventDetailResponse (HOS-3086)', () => {
    it('contains the decision block exactly, once', () => {
        expect(source.split(BLOCK).length - 1).toBe(1);
        expect(source.split('decideEventDetailResponse(').length - 1).toBe(1);
        expect(source.split('redirectToEventSuccessor(').length - 1).toBe(1);
    });

    it('decides right after the missing-detail branch, before anything renders', () => {
        const missingAt = source.indexOf('if (!result.ok) return respondToMissingDetail(');
        const rawAt = source.indexOf('const rawEvent = result.data');
        const blockAt = source.indexOf(BLOCK);

        expect(missingAt).toBeGreaterThan(-1);
        expect(rawAt).toBeGreaterThan(missingAt);
        expect(blockAt).toBeGreaterThan(rawAt);
        // Nothing between the raw payload and the decision may answer first.
        expect(source.slice(rawAt, blockAt)).not.toMatch(/\breturn\b/);
    });

    it('renders only the decision: no second transform, no other status', () => {
        expect(source).not.toMatch(/toEventDetailProps\(/);
        expect(source.match(/Astro\.response\.status\s*=/g) ?? []).toHaveLength(1);
    });

    it('hands DetailLayout the same translation, with no page-level noindex', () => {
        const layoutTag = /<DetailLayout\b([^>]*)>/.exec(source)?.[1] ?? '';
        expect(layoutTag, 'the page renders DetailLayout').not.toBe('');
        expect(layoutTag).toMatch(/\btranslation=\{translation\}/);
        expect(layoutTag).not.toMatch(/\bnoindex\b/);
    });

    it('uses isPast only for the header badge, never to gate content or indexing', () => {
        const uses = source.match(/\bisPast\b/g) ?? [];
        // One destructuring from the event props + one prop on the header.
        expect(uses).toHaveLength(3);
        expect(source).toMatch(/^\s*isPast,$/m);
        expect(source).toMatch(/^\s*isPast=\{isPast\}$/m);
    });
});
