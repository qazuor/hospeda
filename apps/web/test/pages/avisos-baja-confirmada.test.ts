/**
 * Source-level tests for the venue notice unsubscribe landing page (HOS-2267 6.5).
 * The page is session-blind and noindex, and its text exists in es/en/pt.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/avisos/baja-confirmada/index.astro'),
    'utf8'
);
const locale = (lang: 'es' | 'en' | 'pt') =>
    JSON.parse(
        readFileSync(
            resolve(__dirname, `../../../../packages/i18n/src/locales/${lang}/venue.json`),
            'utf8'
        )
    ).noticeUnsubscribe as Record<string, string>;

const confirmPage = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/avisos/baja/index.astro'),
    'utf8'
);
const island = readFileSync(
    resolve(__dirname, '../../src/components/venue/VenueNoticeUnsubscribeConfirm.client.tsx'),
    'utf8'
);

describe('avisos/baja confirmation page (GET never unsubscribes)', () => {
    it('is noindex, session-blind and never cached', () => {
        expect(confirmPage).toContain('noindex={true}');
        expect(confirmPage).not.toMatch(/Astro\.locals|Astro\.cookies|Astro\.request\.headers/);
        expect(confirmPage).toContain('private, no-store');
    });

    it('reads the token and hands it to the island, which POSTs only on click', () => {
        expect(confirmPage).toContain("searchParams.get('token')");
        expect(confirmPage).toContain('client:load');
        expect(island).toContain("method: 'POST'");
        expect(island).toContain('/api/v1/public/venue-notifications/unsubscribe');
        expect(island).toContain('onClick');
        expect(island).toContain('/avisos/baja-confirmada/');
        expect(island).toContain('?reason=invalid');
    });

    it('is excluded from the sitemap', () => {
        const sitemap = readFileSync(
            resolve(__dirname, '../../src/lib/seo/static-sitemap-pages.ts'),
            'utf8'
        );
        expect(sitemap).toContain("'/avisos/baja/': 'noindex'");
    });
});

describe('avisos/baja-confirmada page', () => {
    it('is noindex and reads neither session nor cookies', () => {
        expect(page).toContain('noindex={true}');
        expect(page).not.toMatch(/Astro\.locals|Astro\.cookies|Astro\.request\.headers/);
    });

    it('switches to the invalid copy on ?reason=invalid', () => {
        expect(page).toContain("searchParams.get('reason')");
        expect(page).toContain('venue.noticeUnsubscribe.invalidTitle');
        expect(page).toContain('venue.noticeUnsubscribe.title');
    });

    it.each(['es', 'en', 'pt'] as const)('has every key in %s', (lang) => {
        const keys = [
            'title',
            'description',
            'invalidTitle',
            'invalidDescription',
            'manageLink',
            'homeLink',
            'confirmTitle',
            'confirmDescription',
            'confirmButton',
            'confirming',
            'networkError',
            'keepLink'
        ];
        for (const key of keys) expect(locale(lang)[key]?.length ?? 0).toBeGreaterThan(0);
    });

    it('translates en and pt for real (never a copy of es)', () => {
        for (const key of Object.keys(locale('es'))) {
            expect(locale('en')[key]).not.toBe(locale('es')[key]);
            expect(locale('pt')[key]).not.toBe(locale('es')[key]);
        }
    });
});
