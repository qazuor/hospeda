/**
 * Source-level tests for the «Avisame para la próxima fecha» confirmation page (HOS-2267 OQ-6).
 * Opening the page never changes anything, it is session-blind and noindex, the island POSTs only
 * on click, and its text exists in es, en and pt.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');
const page = read('../../src/pages/[lang]/avisos/reactivar/index.astro');
const island = read('../../src/components/venue/VenueNoticeRearmConfirm.client.tsx');
const locale = (lang: 'es' | 'en' | 'pt') =>
    JSON.parse(read(`../../../../packages/i18n/src/locales/${lang}/venue.json`))
        .noticeRearm as Record<string, string>;

describe('avisos/reactivar confirmation page (GET never re-arms)', () => {
    it('is noindex, session-blind and never cached', () => {
        expect(page).toContain('noindex={true}');
        expect(page).not.toMatch(/Astro\.locals|Astro\.cookies|Astro\.request\.headers/);
        expect(page).toContain('private, no-store');
    });

    it('reads the token and hands it to the island, which POSTs only on click', () => {
        expect(page).toContain("searchParams.get('token')");
        expect(page).toContain('client:load');
        expect(island).toContain("method: 'POST'");
        expect(island).toContain('/api/v1/public/venue-notifications/rearm');
        expect(island).toContain('onClick');
        expect(island).not.toMatch(/useEffect\([^)]*fetch/s);
    });

    it('asks the question inside the island, so the outcome replaces it (P-403)', () => {
        expect(page).not.toContain('description={pageDescription}\n        hideBlob');
        expect(island).toContain("t('venue.noticeRearm.description')");
    });

    it('is excluded from the sitemap', () => {
        const sitemap = read('../../src/lib/seo/static-sitemap-pages.ts');
        expect(sitemap).toContain("'/avisos/reactivar/': 'noindex'");
    });

    it('has every text in es, en and pt, translated', () => {
        const es = locale('es');
        for (const key of Object.keys(es)) {
            for (const lang of ['en', 'pt'] as const) {
                const text = locale(lang)[key];
                expect(text, `${lang}.${key}`).toBeTruthy();
                if (key !== 'confirming') expect(text, `${lang}.${key}`).not.toBe(es[key]);
            }
        }
        expect(es.doneDescription).toContain('{{date}}');
    });
});
