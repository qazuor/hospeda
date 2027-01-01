/** HOS-3464: the signed agreement link page is private and session-blind (AC-4.6). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRecordingExcludedPath } from '@/lib/analytics/recording-exclusions';
import { isReplayExcludedPath } from '@/lib/observability/sentry-privacy';
import { NON_SITEMAP_STATIC_PAGES } from '@/lib/seo/static-sitemap-pages';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');
const source = read('pages/[lang]/acuerdo/index.astro');
const island = read('components/agreement-link/AgreementLinkPage.client.tsx');
const form = read('components/agreement-link/AgreementLinkAuthorize.client.tsx');
const hook = read('hooks/use-agreement-authorize.ts');

describe('acuerdo page', () => {
    it('is noindex, nofollow, no-referrer and out of the sitemap', () => {
        expect(source).toMatch(/\bnoindex\s+nofollow\b/);
        expect(source).toContain("set('Referrer-Policy', 'no-referrer')");
        expect(source).toContain('name="referrer" content="no-referrer"');
        expect(NON_SITEMAP_STATIC_PAGES['/acuerdo/']).toBe('noindex');
    });

    it('loads no analytics and no recorder', () => {
        expect(source).toContain(
            '<StandaloneLayout locale={locale} analytics={false} actAsBar={false}>'
        );
        expect(isRecordingExcludedPath({ pathname: '/es/acuerdo/' })).toBe(true);
        expect(isReplayExcludedPath('/es/acuerdo/')).toBe(true);
    });

    it('reads no session and keeps the token out of storage and logs', () => {
        expect(source).not.toMatch(/Astro\.(locals\.(user|session)|cookies|request)/);
        for (const code of [island, form, hook]) {
            expect(code).not.toMatch(
                /localStorage|sessionStorage|console\.|webLogger|auth-client|useSession|useRememberedPayerEmail|accountEmail/
            );
        }
    });
});
