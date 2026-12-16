/**
 * @file referral-link-page.test.ts
 * @description HOS-3056 (AC-4): `/r/{code}/` is wired like `/go/{slug}/`. The
 * redirect logic is asserted behaviourally in
 * `test/lib/attribution/referral-link.test.ts`; this file asserts the `.astro`
 * page against its source (Astro frontmatter cannot render under Vitest).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isLanguageNeutralRoute } from '../../src/lib/middleware-helpers';
import { LANGUAGE_NEUTRAL_PREFIXES } from '../../src/lib/routes';

const PAGE = resolve(__dirname, '../../src/pages/r/[code].astro');

describe('/r/[code].astro', () => {
    const src = readFileSync(PAGE, 'utf8');
    const cacheCall = src.match(/applyCacheHeaders\(\{[\s\S]*?\}\);/)?.[0] ?? '';
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    it('is never cacheable', () => {
        expect(cacheCall).toMatch(/\bcacheable:\s*false\b/);
    });

    it('answers through buildReferralLinkResponse with the public API URL and page headers', () => {
        expect(code).toMatch(
            /return buildReferralLinkResponse\(\{\s*code,\s*apiUrl:\s*getApiUrl\(\),\s*baseHeaders:\s*Astro\.response\.headers\s*\}\)/
        );
    });

    it('makes no API call and reads no session or cookie (stays session-blind)', () => {
        expect(code).not.toMatch(/Astro\.locals\.user|Astro\.cookies|cookie|Api\.|apiClient/i);
    });

    it('is exempt from the locale redirect', () => {
        expect(LANGUAGE_NEUTRAL_PREFIXES).toContain('/r/');
        expect(isLanguageNeutralRoute({ path: '/r/AB3K9X2Q/' })).toBe(true);
        expect(isLanguageNeutralRoute({ path: '/es/r/AB3K9X2Q/' })).toBe(false);
    });
});
