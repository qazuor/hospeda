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

const longSentence =
    'Pueblo agropecuario del sur de Entre Ríos, nacido alrededor de la estación en 1909, con patrimonio ferroviario y un entorno rural tranquilo.';
const longEnglishSentence =
    'Agro-livestock town in southern Entre Ríos, born around the railway station in 1909, with railway heritage and a peaceful rural environment.';
const riversideSentence =
    'Pueblo tranquilo junto al río, con playas y una extensa costanera arbolada ideal para caminar.';
const oversizedSentence = `Una descripción ${'con muchos detalles '.repeat(8)}del delta.`;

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

    const brandSeparators = [' | ', ' - ', ' – ', ' — ', ' · ', ': '];

    it.each(brandSeparators)('preserves an existing brand after %j', (separator) => {
        const title = `Carnaval del País 2026 en Gualeguaychú${separator}Hospeda`;

        const metadata = buildEventDetailMetadata({ ...event, seo: { title } });

        expect(metadata.title).toBe(title);
    });

    it.each(brandSeparators)('strips the suffix after %j at 61 characters', (separator) => {
        const landmark = separator === ': ' ? 'esteros' : 'montes';
        const title = `Ceibas, Entre Ríos: una parada cerca de los ${landmark}.`;
        const branded = `${title}${separator}Hospeda`;

        const metadata = buildDestinationDetailMetadata({
            ...destination,
            seo: { title: branded }
        });

        expect(branded).toHaveLength(61);
        expect(metadata.title).toBe(title);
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

    it.each([
        '-Hospeda',
        '- hospeda',
        ' - hOsPeDa'
    ])('preserves and strips a noncanonical brand suffix (%s) at the appropriate lengths', (suffix) => {
        const shortTitle = `Guía de Colón${suffix}`;
        const longTitle = 'Ceibas, Entre Ríos: una parada cerca de los montes del litoral';
        const buildTitle = (title: string) =>
            buildDestinationDetailMetadata({ ...destination, seo: { title } }).title;

        expect(buildTitle(shortTitle)).toBe(shortTitle);
        expect(buildTitle(`${longTitle}${suffix}`)).toBe(longTitle);
    });

    it('does not treat a mention of Hospeda without a separator as a suffix', () => {
        const metadata = buildEventDetailMetadata({
            ...event,
            seo: { title: 'Viajá con Hospeda' }
        });

        expect(metadata.title).toBe('Viajá con Hospeda | Hospeda');
    });
});

describe('description selection for destinations', () => {
    const lead = 'Descubrí Ceibas, Entre Ríos.';
    const tail = 'Encontrá 12 alojamientos en Hospeda.';
    const withStays = { ...destination, accommodationsCount: 12 };
    const longName = 'Ceibas del Litoral '.repeat(7).trim();

    it('drops the count when the shorter prefix with lead and count falls below 120 characters', () => {
        const prefix = 'Hay senderos. El río está cerca.';
        const summary = `${prefix} ${riversideSentence}`;

        const metadata = buildDestinationDetailMetadata({ ...withStays, summary });

        expect(metadata.description).toBe(`${lead} ${riversideSentence}`);
    });

    it('(b) drops the count rather than giving up the lead or summary', () => {
        const metadata = buildDestinationDetailMetadata({
            ...withStays,
            summary: riversideSentence
        });

        expect(metadata.description).toBe(`${lead} ${riversideSentence}`);
    });

    it('(c) keeps the count when the summary fits with it but not with the lead', () => {
        const summary = `${'Hay humedales y '.repeat(6)}también hay senderos.`;
        const metadata = buildDestinationDetailMetadata({ ...withStays, name: longName, summary });

        expect(metadata.description).toBe(`${summary} ${tail}`);
    });

    it('(d) prefers the 140-character sentence to “Tiene un museo.” when only the fragment fits', () => {
        const summary = `${longSentence} Tiene un museo.`;
        const metadata = buildDestinationDetailMetadata({
            ...destination,
            name: longName,
            summary
        });

        expect(metadata.description).toBe(longSentence);
        expect(metadata.description).toHaveLength(140);
    });

    const larroqueSummaries = [
        ['es', 'long first', `${longSentence} Tiene un museo.`, longSentence],
        ['es', 'short first', `Tiene un museo. ${longSentence}`, longSentence],
        ['en', 'long first', `${longEnglishSentence} It has a museum.`, longEnglishSentence],
        ['en', 'short first', `It has a museum. ${longEnglishSentence}`, longEnglishSentence]
    ] as const;

    describe.each([0, 2])('Larroque with %i stays', (accommodationsCount) => {
        it.each(
            larroqueSummaries
        )('keeps the long sentence in %s (%s)', (locale, _order, summary, expected) => {
            const metadata = buildDestinationDetailMetadata({
                ...destination,
                name: 'Larroque',
                locale,
                summary,
                accommodationsCount
            });

            expect(metadata.description).toBe(expected);
        });
    });

    it('(e) keeps lead and count if no complete summary fits', () => {
        const metadata = buildDestinationDetailMetadata({
            ...withStays,
            summary: oversizedSentence
        });

        expect(metadata.description).toBe(`${lead} ${tail}`);
    });

    it('(e) keeps only the lead if neither summary nor count fits with it', () => {
        const metadata = buildDestinationDetailMetadata({
            ...withStays,
            name: longName,
            summary: oversizedSentence
        });

        expect(metadata.description).toBe(`Descubrí ${longName}, Entre Ríos.`);
    });
});

describe('description selection for events', () => {
    const lead = 'Agendá Fiesta del Río en Colón: 14–16 de febrero de 2027.';
    const tail = 'Encontrá dónde alojarte cerca.';
    const withStays = { ...event, hasNearbyStays: true };
    const venue = 'Anfiteatro Municipal del Parque Costero del Bicentenario';

    it('(a) tries a shorter lead with the tail before dropping the tail', () => {
        const summary = 'Habrá música en vivo y puestos de comida.';
        const metadata = buildEventDetailMetadata({ ...withStays, venue, summary });

        expect(metadata.description).toBe(`${lead} ${summary} ${tail}`);
    });

    it('(b) keeps the name, city and date with the summary when the long venue does not fit', () => {
        const metadata = buildEventDetailMetadata({
            ...withStays,
            venue,
            summary: riversideSentence
        });

        expect(metadata.description).toBe(`${lead} ${riversideSentence}`);
    });

    it('keeps the long venue, city and date when the shorter fragment still yields at least 120 characters', () => {
        const metadata = buildEventDetailMetadata({
            ...withStays,
            venue,
            summary: `${longSentence} Hay feria.`
        });

        expect(metadata.description).toBe(
            `Agendá Fiesta del Río en ${venue}, Colón: 14–16 de febrero de 2027. Hay feria.`
        );
    });

    it('keeps the dated Colón lead with an 80-character summary ahead of a generic lead with the stays tail', () => {
        const summary =
            'Música en vivo, feria artesanal y puestos de comida regional a orillas de Colón.';

        const metadata = buildEventDetailMetadata({ ...withStays, summary });

        expect(metadata.description).toBe(`${lead} ${summary}`);
    });

    it('(c) keeps the tail when no lead fits with the summary', () => {
        const summary = `${'Habrá música y '.repeat(7)}también talleres.`;
        const metadata = buildEventDetailMetadata({ ...withStays, summary });

        expect(metadata.description).toBe(`${summary} ${tail}`);
    });

    it('(d) keeps only the complete sentence when neither a lead nor the tail fits', () => {
        const metadata = buildEventDetailMetadata({ ...withStays, summary: longSentence });

        expect(metadata.description).toBe(longSentence);
    });

    it('(e) keeps lead and tail if the only sentence is too long', () => {
        const metadata = buildEventDetailMetadata({ ...withStays, summary: oversizedSentence });

        expect(metadata.description).toBe(`${lead} ${tail}`);
    });

    it('(e) keeps the lead if there is no nearby-stays tail or complete summary', () => {
        const metadata = buildEventDetailMetadata({ ...event, summary: 'Una fiesta junto al río' });

        expect(metadata.description).toBe(`${lead} Conocé los detalles de esta edición.`);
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

    it('keeps the summary and a shorter English lead rather than the nearby-stays tail', () => {
        const summary =
            'Local musicians and artisans gather along the river for three days of outdoor concerts, food stalls and family workshops.';
        const input = { ...event, locale: 'en', hasNearbyStays: true, summary } as const;

        const metadata = buildEventDetailMetadata(input);

        expect(metadata.description).toBe(`Find out more about this event. ${summary}`);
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
        ['pt', 'o que fazer e onde ficar', 'Conheça', 'Encontre 2 hospedagens na Hospeda.']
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

    it.each([
        [
            'en',
            'Agro-livestock town in southern Entre Ríos, born around the railway station in 1909, with railway heritage and a peaceful rural setting.'
        ],
        [
            'pt',
            'Cidade agropecuária no sul de Entre Ríos, fundada em torno da estação em 1909, com patrimônio ferroviário e uma tranquila paisagem rural.'
        ],
        [
            'es',
            'Pueblo agropecuario del sur de Entre Ríos, nacido alrededor de la estación en 1909, con patrimonio ferroviario y un entorno rural tranquilo.'
        ]
    ] as const)('keeps the complete long summary in %s when the lead does not fit', (locale, summary) => {
        const input = { ...destination, locale, name: 'Larroque', summary };

        const metadata = buildDestinationDetailMetadata(input);
        const withStays = buildDestinationDetailMetadata({ ...input, accommodationsCount: 2 });

        expect(metadata.description).toBe(summary);
        expect(withStays.description).toBe(summary);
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
