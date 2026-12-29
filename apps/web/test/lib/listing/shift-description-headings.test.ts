/**
 * An owner writing «# Título» in a listing description must not produce a second `<h1>`
 * on the detail page, in any of the three verticals.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shiftDescriptionHeadings } from '@/lib/listing/shift-description-headings';
import { renderContent } from '@/lib/render-content';

const read = (path: string) => readFileSync(resolve(__dirname, '../../../src', path), 'utf8');

describe('shiftDescriptionHeadings', () => {
    it('turns «# Título» into an h3', () => {
        const html = shiftDescriptionHeadings({
            html: renderContent({ raw: '# Título\n\nTexto', siteOrigin: '', locale: 'es' })
        });

        expect(html).not.toMatch(/<\/?h[12]\b/);
        expect(html).toMatch(/<h3[^>]*>Título<\/h3>/);
    });

    it('shifts deeper levels one down, up to h6', () => {
        const html = shiftDescriptionHeadings({
            html: '<h2 id="a">a</h2><H3>b</H3><h4>c</h4><h5>d</h5><h6>e</h6><hr>'
        });

        expect(html).toBe('<h3 id="a">a</h3><h4>b</h4><h5>c</h5><h6>d</h6><h6>e</h6><hr>');
    });
});

describe.each([
    ['accommodation', 'components/accommodation/Description.astro'],
    ['venue', 'components/venue/VenueDescription.astro'],
    ['experience', 'components/experience/ExperienceDescription.astro']
])('%s description', (_vertical, path) => {
    it('shifts the headings of the HTML it emits', () => {
        const source = read(path);

        expect(source).toContain('shiftDescriptionHeadings({ html:');
        expect(source).not.toMatch(/set:html=\{(richHtml|descriptionHtml)\}/);
    });
});
