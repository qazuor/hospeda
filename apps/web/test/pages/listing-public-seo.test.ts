import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toExperienceDetailPageProps, toVenueDetailPageProps } from '@/lib/api/transforms';

describe.each([
    { segment: 'comer-y-salir', entity: 'venue', transform: toVenueDetailPageProps },
    { segment: 'experiencias', entity: 'experience', transform: toExperienceDetailPageProps }
])('public SEO for $segment', ({ segment, entity, transform }) => {
    it('keeps the stored overrides in the public detail data, even on a translated page', () => {
        const seo = { title: 'A title configured by the owner', description: 'An SEO description' };
        const detail = transform({
            item: { name: 'Default title', summary: 'Default summary', seo },
            locale: 'pt'
        });

        expect(detail.seo).toEqual(seo);
        expect(detail.name).toBe('Default title');
    });

    it('feeds the transformed overrides and their fallbacks into the page metadata', () => {
        const source = readFileSync(
            new URL(`../../src/pages/[lang]/${segment}/[slug].astro`, import.meta.url),
            'utf8'
        );

        expect(source).toContain(`const seoTitle = ${entity}.seo?.title?.trim() || ${entity}.name`);
        // HOS-3212: override, then summary, then generated copy, all through
        // resolveSeoDescription (a Spanish summary never reaches en/pt).
        expect(source).toMatch(
            new RegExp(
                `resolveSeoDescription\\(\\{[\\s\\S]*?stored:\\s*${entity}\\.seo\\?\\.description\\?\\.trim\\(\\)[\\s\\S]*?summary:\\s*${entity}\\.summary`
            )
        );
        expect(source).toMatch(
            /<DetailLayout\b[^>]+title=\{seoTitle\}[^>]+description=\{seoDescription\}/
        );
    });
});
