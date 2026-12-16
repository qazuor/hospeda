/**
 * @file event-succession-wiring.test.ts
 * @description HOS-3086 — the event detail page hands a loaded event to
 * `respondToEventSuccession` before rendering, and otherwise stays a full,
 * indexable 200 (a past event only shows its "finished" badge).
 *
 * `.astro` frontmatter cannot render in Vitest, so the wiring is source-based
 * (the pattern of `retired-slug-redirect-wiring.test.ts`). The decision itself
 * is the pure function tested in `test/lib/events/event-succession.test.ts`.
 *
 * Strict rather than a substring search: the call must be EXACTLY the
 * expected statement with EXACTLY the expected arguments, followed by
 * `if (successionRedirect) return successionRedirect;`, and it must sit after
 * the missing-detail branch and before any other read of the event.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/eventos/[slug].astro'),
    'utf8'
);

const STATEMENT =
    /^const successionRedirect = respondToEventSuccession\(\{\n([\s\S]*?)\n\}\);\nif \(successionRedirect\) return successionRedirect;$/m;

describe('event succession wiring (HOS-3086)', () => {
    it('calls respondToEventSuccession once, with exactly the expected arguments', () => {
        expect(source.split('respondToEventSuccession(').length - 1, 'one call').toBe(1);

        const match = STATEMENT.exec(source);
        expect(match, 'the statement and its return are exactly as expected').not.toBeNull();

        const args = (match?.[1] ?? '').split('\n').map((line) => line.trim().replace(/,$/, ''));
        expect(args).toEqual([
            'event: rawEvent',
            'slug',
            'locale',
            'locals: Astro.locals',
            'headers: Astro.response.headers',
            'search: Astro.url.search'
        ]);
    });

    it('decides right after the missing-detail branch, before anything renders', () => {
        const missingAt = source.indexOf('if (!result.ok) return respondToMissingDetail(');
        const rawAt = source.indexOf('const rawEvent = result.data');
        const decideAt = source.indexOf('const successionRedirect = respondToEventSuccession(');
        const transformAt = source.indexOf('toEventDetailProps({');

        expect(missingAt).toBeGreaterThan(-1);
        expect(rawAt).toBeGreaterThan(missingAt);
        expect(decideAt).toBeGreaterThan(rawAt);
        expect(transformAt).toBeGreaterThan(decideAt);
        // Nothing between the raw payload and the decision may answer first.
        expect(source.slice(rawAt, decideAt)).not.toMatch(/\breturn\b/);
    });
});

describe('a past event without a published successor stays a full 200 (HOS-3086)', () => {
    const layoutTag = /<DetailLayout\b([^>]*)>/.exec(source)?.[1] ?? '';

    it('renders through DetailLayout with no noindex', () => {
        expect(layoutTag, 'the page renders DetailLayout').not.toBe('');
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
