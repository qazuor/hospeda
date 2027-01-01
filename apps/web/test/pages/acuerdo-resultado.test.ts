/** HOS-3462: the return page of an agreement authorization (AC-3.13, AC-4.6). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { isRecordingExcludedPath } from '@/lib/analytics/recording-exclusions';
import { isReplayExcludedPath } from '@/lib/observability/sentry-privacy';
import { NON_SITEMAP_STATIC_PAGES } from '@/lib/seo/static-sitemap-pages';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');
const source = read('pages/[lang]/acuerdo/resultado/index.astro');
const layout = read('layouts/StandaloneLayout.astro');
const strip =
    /<script is:inline>([\s\S]*?)<\/script>/.exec(
        read('components/billing/StripMercadoPagoReturnParams.astro')
    )?.[1] ?? '';

describe('acuerdo/resultado page', () => {
    it('shows only the confirming copy and queries nothing', () => {
        expect(source).toContain("<h1>{t('billing.agreements.result.confirming')}</h1>");
        expect(source).not.toMatch(/client:|fetch\(|Api\.|apiClient/);
    });

    it('is noindex, no-referrer, without analytics, recorder or session', () => {
        expect(source).toMatch(/\bnoindex\s+nofollow\b/);
        expect(source).toContain("set('Referrer-Policy', 'no-referrer')");
        expect(source).toContain('analytics={false} actAsBar={false}');
        expect(source).not.toMatch(/Astro\.(locals\.(user|session)|cookies|request)/);
        expect(NON_SITEMAP_STATIC_PAGES['/acuerdo/resultado/']).toBe('noindex');
        expect(isRecordingExcludedPath({ pathname: '/es/acuerdo/resultado/' })).toBe(true);
        expect(isReplayExcludedPath('/es/acuerdo/resultado/')).toBe(true);
    });

    it('mounts the scrub in a head-early slot that runs before every other script', () => {
        expect(source).toContain('<StripMercadoPagoReturnParams slot="head-early" />');
        const slot = layout.indexOf('<slot name="head-early" />');
        expect(slot).toBeGreaterThan(-1);
        for (const later of ['<AccountLocaleRedirectScript />', '<ThemeFoucScript />']) {
            expect(layout.indexOf(later)).toBeGreaterThan(slot);
        }
    });

    it('removes preapproval_id from the address', () => {
        const replaced: string[] = [];
        const window = {
            location: {
                href: 'https://hospeda.com.ar/es/acuerdo/resultado/?preapproval_id=abc123'
            },
            history: {
                state: null,
                replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url)
            }
        };
        runInNewContext(strip, { window, URL });

        expect(replaced).toEqual(['/es/acuerdo/resultado/']);
    });
});
