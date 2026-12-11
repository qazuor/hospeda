import { trans } from '@repo/i18n';
import { describe, expect, it } from 'vitest';
import { resolveWhatsNewSeeAllLink } from '../../../src/services/newsletter/whats-new-see-all-link.js';

const SITE = 'https://staging.hospeda.com.ar';

describe('resolveWhatsNewSeeAllLink', () => {
    it.each(['es', 'en', 'pt'] as const)('builds the %s link from the site URL', (locale) => {
        const result = resolveWhatsNewSeeAllLink({ locale, siteUrl: SITE });

        expect(result).toEqual({
            text: trans[locale]['newsletter.whatsNewSeeAll.text'],
            label: trans[locale]['newsletter.whatsNewSeeAll.link'],
            url: `${SITE}/${locale}/mi-cuenta/novedades/`
        });
    });

    it('translates en and pt instead of reusing es', () => {
        const es = resolveWhatsNewSeeAllLink({ locale: 'es', siteUrl: SITE });

        expect(resolveWhatsNewSeeAllLink({ locale: 'en', siteUrl: SITE })?.text).not.toBe(es?.text);
        expect(resolveWhatsNewSeeAllLink({ locale: 'pt', siteUrl: SITE })?.text).not.toBe(es?.text);
    });

    it('falls back to es for an unknown locale and tolerates a trailing slash', () => {
        expect(resolveWhatsNewSeeAllLink({ locale: 'fr', siteUrl: `${SITE}/` })?.url).toBe(
            `${SITE}/es/mi-cuenta/novedades/`
        );
    });
});
