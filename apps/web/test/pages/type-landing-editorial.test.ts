import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pages = [
    { path: 'alojamientos/tipo/[type]', robotsFlag: 'noindex', suppressionFlag: 'noindex' },
    {
        path: 'eventos/categoria/[category]',
        robotsFlag: 'noindex',
        suppressionFlag: 'noindex || hasError'
    },
    {
        path: 'comer-y-salir/rubro/[rubro]',
        robotsFlag: 'isEmptyCollection',
        suppressionFlag: 'isEmptyCollection || hasError'
    },
    {
        path: 'experiencias/tipo/[type]',
        robotsFlag: 'isEmptyCollection',
        suppressionFlag: 'isEmptyCollection || hasError'
    }
];

describe('type landing editorial SSR wiring', () => {
    it.each(pages)('passes the route page and robots decision for $path', ({
        path,
        robotsFlag,
        suppressionFlag
    }) => {
        const source = readFileSync(
            resolve(__dirname, `../../src/pages/[lang]/${path}/index.astro`),
            'utf8'
        );
        const layout = source.match(/<ListingLayout\b[^>]+>/)?.[0];
        const editorial = source.match(/<TypeLandingEditorial\b[^>]+/)?.[0];

        expect(layout).toContain(`noindex={${robotsFlag}}`);
        expect(editorial).toContain(`noindex={${suppressionFlag}}`);
        expect(editorial).toContain('page={page}');
        expect(source).not.toContain('<FAQPageJsonLd');
    });

    it('renders visible FAQs on page one and only publishes their schema when indexable', () => {
        const source = readFileSync(
            resolve(__dirname, '../../src/components/shared/TypeLandingEditorial.astro'),
            'utf8'
        );

        expect(source).toMatch(/if \(page !== 1\) return;[\s\S]*<FaqAccordion/);
        expect(source).toMatch(/if \(!copy\) return;[\s\S]*<FaqAccordion/);
        expect(source).toMatch(
            /<FaqAccordion groups=\{\[\{ items: copy\.faqs \}\]\}[\s\S]*\{!noindex && !hostNoindex && \(\s*<FAQPageJsonLd/
        );
        expect(source).toContain('sections={copy.faqs.map');
        expect(source).toContain(
            'parseNoindexHosts(getNoindexHosts()).includes(Astro.url.hostname.toLowerCase())'
        );
    });
});
