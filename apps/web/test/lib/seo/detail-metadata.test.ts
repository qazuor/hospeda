import { describe, expect, it } from 'vitest';
import {
    buildDestinationDetailMetadata,
    buildEventDetailMetadata
} from '@/lib/seo/detail-metadata';

const destination = { locale: 'es', name: 'Ceibas', province: 'Entre Ríos' } as const;
const event = {
    locale: 'es',
    name: 'Fiesta del Río',
    city: 'Colón',
    startDate: '2027-02-14T00:00:00Z',
    endDate: '2027-02-16T00:00:00Z',
    isAllDay: true,
    isPast: false
} as const;

describe('curated fields', () => {
    it.each([
        buildDestinationDetailMetadata,
        buildEventDetailMetadata
    ])('preserves curated copy ahead of the template (%s)', (build) => {
        const description = `Descubrí Ceibas y sus humedales.${' '.repeat(94)}Entrá.`;
        const input = { ...event, seo: { title: 'Una guía editorial', description } };

        const metadata = build(input);

        expect(metadata).toEqual({ title: 'Una guía editorial | Hospeda', description });
    });

    it.each([
        1, 70, 119, 120, 160, 161
    ])('keeps any curated description up to 160 characters (size %s)', (size) => {
        const description = 'a'.repeat(size);
        const input = { ...destination, seo: { title: 'Guía de Ceibas', description } };

        const metadata = buildDestinationDetailMetadata(input);

        expect(metadata.title).toBe('Guía de Ceibas | Hospeda');
        expect(metadata.description).toBe(
            size <= 160 ? description : 'Descubrí Ceibas, Entre Ríos.'
        );
    });

    it.each(['', '   '])('falls back to the template for a blank curated description', (blank) => {
        const input = { ...destination, seo: { title: 'Guía de Ceibas', description: blank } };

        const metadata = buildDestinationDetailMetadata(input);

        expect(metadata.description).toBe('Descubrí Ceibas, Entre Ríos.');
    });

    it('uses a valid curated description even when the title is absent', () => {
        const description = 'a'.repeat(120);
        const input = { ...destination, seo: { description } };

        const metadata = buildDestinationDetailMetadata(input);

        expect(metadata).toEqual({
            title: 'Ceibas, Entre Ríos: qué hacer y dónde dormir',
            description
        });
    });

    it('keeps the brand at 60 characters and removes it at 61, without doubling it', () => {
        const title = 'Ceibas, Entre Ríos: una parada cerca de los montes';
        const buildTitle = (stored: string) =>
            buildDestinationDetailMetadata({ ...destination, seo: { title: stored } }).title;

        const fits = buildTitle(title);
        const withSuffix = buildTitle(`${title} | Hospeda`);
        const oneOver = buildTitle(`${title}. | Hospeda`);

        expect(fits).toBe(`${title} | Hospeda`);
        expect(fits).toHaveLength(60);
        expect(withSuffix).toBe(fits);
        expect(oneOver).toBe(`${title}.`);
    });

    it.each([
        '|',
        ':',
        '—'
    ])('removes only the brand from a long curated title containing %s', (separator) => {
        const title = `Ceibas ${separator} Sabores del litoral y paseos por los humedales del delta`;

        const metadata = buildDestinationDetailMetadata({
            ...destination,
            seo: { title: `${title} | Hospeda` }
        });

        expect(metadata.title).toBe(title);
    });

    it('preserves a long curated title that has no brand or separators', () => {
        const title = 'Visita al pueblo ferroviario a orillas del río Gualeguay y alrededores';

        const metadata = buildDestinationDetailMetadata({ ...destination, seo: { title } });

        expect(metadata.title).toBe(title);
    });
});

describe('event fallback', () => {
    it('fits an unabbreviated confirmed range and drops the extra hook first', () => {
        const input = { ...event, hasNearbyStays: true };

        const metadata = buildEventDetailMetadata(input);

        expect(metadata.title).toBe('Fiesta del Río 2027, Colón — 14 al 16 de febrero');
        expect(metadata.description).toContain('febrero');
        expect(metadata.description).toContain('Encontrá dónde alojarte cerca.');
    });

    it.each([
        ['es', 'está previsto para enero de 2027'],
        ['en', 'is planned for January 2027'],
        ['pt', 'está previsto para janeiro de 2027']
    ] as const)('writes the estimated month only in the description in %s', (locale, expected) => {
        const input = {
            ...event,
            locale,
            name: 'Festival 2027',
            startDate: '2027-01-01T00:00:00Z',
            precision: 'MONTH'
        } as const;

        const metadata = buildEventDetailMetadata(input);

        expect(metadata.title).toBe('Festival 2027, Colón');
        expect(metadata.description).toContain(expected);
        expect(metadata.description).toMatch(/^\p{Lu}.*\.$/u);
        expect(metadata.description).not.toMatch(/\b(?:est|ene|jan)\.|…|\b1\b/u);
    });

    it('describes a historical edition without advertising a future date or another edition', () => {
        const input = { ...event, isPast: true, hasNearbyStays: true };

        const metadata = buildEventDetailMetadata(input);

        expect(metadata.title).toBe('Fiesta del Río 2027, Colón');
        expect(metadata.description).toContain('se realizó en Colón');
        expect(metadata.description).not.toMatch(/próxima edición|Agendá|alojarte/u);
    });

    it('does not invent a date or shorten an indivisible official name', () => {
        const name = 'Gran Encuentro Internacional de Música, Danza y Artesanías del Litoral';
        const input = { ...event, name, startDate: '' };

        const metadata = buildEventDetailMetadata(input);

        expect(metadata.title).toBe(name);
        expect(metadata.description).not.toMatch(/2027|Invalid Date/u);
    });
});

describe('destination fallback', () => {
    it.each([
        ['es', 'Argentina: qué hacer y dónde dormir', 'Descubrí Argentina.'],
        ['en', 'Argentina: things to do and where to stay', 'Explore Argentina.'],
        ['pt', 'Argentina: o que fazer e onde ficar', 'Conheça Argentina.']
    ] as const)('omits an absent province from both head fields in %s', (locale, title, description) => {
        const metadata = buildDestinationDetailMetadata({ locale, name: 'Argentina' });

        expect(metadata).toEqual({ title, description });
    });

    it.each([
        ['es', 'qué hacer y dónde dormir', 'Descubrí', 'Encontrá 2 alojamientos en Hospeda.'],
        ['en', 'things to do and where to stay', 'Explore', 'Find 2 places to stay on Hospeda.'],
        ['pt', 'o que fazer e onde ficar', 'Conheça', 'Encontre 2 hospedagens no Hospeda.']
    ] as const)('localizes the visit hook and verified positive count in %s', (locale, hook, verb, count) => {
        const input = {
            ...destination,
            locale,
            accommodationsCount: 2,
            summary: 'El río está cerca.'
        };

        const metadata = buildDestinationDetailMetadata(input);

        expect(metadata.title).toBe(`Ceibas, Entre Ríos: ${hook}`);
        expect(metadata.description).toBe(`${verb} Ceibas, Entre Ríos. ${input.summary} ${count}`);
    });

    it('falls back to the visit-only title when both hooks would exceed 60', () => {
        const input = { ...destination, name: 'Villa Concepción del Uruguay' };

        const metadata = buildDestinationDetailMetadata(input);

        expect(metadata.title).toBe('Villa Concepción del Uruguay, Entre Ríos: qué hacer');
    });

    it('omits a confirmed zero and uses only full sentences that fit the budget', () => {
        const input = {
            ...destination,
            summary: `Una descripción extensa ${'con detalles '.repeat(15)}del delta. Hay senderos. El paisaje…`
        };

        const zero = buildDestinationDetailMetadata({ ...input, accommodationsCount: 0 });
        const unknown = buildDestinationDetailMetadata(input);

        expect(zero).toEqual(unknown);
        expect(zero.description).toBe('Descubrí Ceibas, Entre Ríos. Hay senderos.');
    });

    it('does not leak the Spanish SEO override onto a localized page', () => {
        const input = {
            ...destination,
            locale: 'pt',
            seo: { title: 'Título editorial en castellano' }
        } as const;

        const metadata = buildDestinationDetailMetadata(input);

        expect(metadata.title).toBe('Ceibas, Entre Ríos: o que fazer e onde ficar');
    });
});
