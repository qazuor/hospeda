// turbo-inputs: package-internal (src/data/destination lives in packages/seed)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EVENTS as CONFIRMED_EVENTS } from '../../src/data-migrations/0027-add-confirmed-events-entre-rios-2026';
import { EVENTS as ESTIMATED_EVENTS } from '../../src/data-migrations/0028-add-estimated-events-entre-rios';
import {
    buildSerpSeoPatch,
    meta,
    type SerpSeoCorrection,
    serpSeoCorrections,
    up
} from '../../src/data-migrations/0250-hos-3088-serp-curated';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';
import { buildCtx, type Live, type Row, snapshot } from './__helpers__/0239-translations-fake';

const BRAND_SUFFIX = ' | Hospeda';
const LOCALITY_WORDING = /\b(?:pueblos?|pueblit[oa]s?)\b/i;
const LARROQUE = '020-destination-larroque';
const LARROQUE_ID = deterministicFixtureId({ seedKey: `destination:${LARROQUE}` });

/**
 * The approved texts, written out by hand and NOT derived from the payload, so a change to
 * either side fails here. Titles are stored without the brand suffix the web appends.
 */
const APPLIED: Readonly<Record<string, { readonly title: string; readonly description: string }>> =
    {
        'fiesta-nacional-playa-de-rio-2027': {
            title: 'Fiesta de la Playa 2027 en Concepción del Uruguay',
            description:
                'Fiesta Nacional de la Playa de Río en Concepción del Uruguay: enero de 2027 (estimado), con artistas nacionales, bandas locales, feria y gastronomía.'
        },
        'carnaval-de-gualeguay-2027': {
            title: 'Carnaval de Gualeguay 2027: corsos y comparsas',
            description:
                "Corsos del Carnaval de Gualeguay 2027 en el Corsódromo: las comparsas Si-Sí, K'rumbay y Samba Verá compiten en enero (fecha estimada), en pleno verano."
        },
        'fiesta-nacional-del-lago-federacion-2027': {
            title: 'Fiesta Nacional del Lago 2027 en Federación',
            description:
                'Fiesta Nacional del Lago 2027 en Federación: cuatro noches de música con artistas nacionales y regionales en el Anfiteatro Juancho Garcilazo, en enero.'
        },
        'carnaval-de-concordia-2027': {
            title: 'Carnaval de Concordia 2027: comparsas y corsódromo',
            description:
                'Carnaval de Concordia 2027 en el Corsódromo Atanasio Bonfiglio: compiten Bella Samba, Emperatriz, Imperio y Ráfaga, entre enero y febrero (estimado).'
        },
        'fiesta-provincial-campamentista-2027': {
            title: 'Fiesta del Campamentista 2027 en San José',
            description:
                'Fiesta del Campamentista 2027 en el Balneario San José: música, gastronomía y deportes acuáticos en enero. En 2026 convocó a más de 20.000 personas.'
        },
        'fiesta-nacional-de-la-sandia-2027': {
            title: 'Fiesta de la Sandía 2027 en Santa Ana',
            description:
                'Fiesta Nacional de la Sandía 2027 en Santa Ana: música, gastronomía, producción regional, emprendedores y actividades para toda la familia, en enero.'
        },
        'carnaval-federaense-2027': {
            title: 'Carnaval de Federación 2027: Carnaval Federaense',
            description:
                'Carnaval de Federación 2027: comparsas, batucadas y música en vivo recorren la ciudad en enero (fecha estimada), en paralelo a la Fiesta Nacional del Lago.'
        },
        'ruta-termal-entre-rios-siete-destinos': {
            title: 'Termas de Entre Ríos: la ruta termal en 7 destinos',
            description:
                'Termas de Federación, Chajarí, Concordia, Colón, San José, Villa Elisa y Concepción del Uruguay: el perfil de cada complejo termal y para quién conviene.'
        },
        'mejores-destinos-entre-rios-viajar-con-chicos': {
            title: 'Entre Ríos con chicos: los mejores destinos',
            description:
                'Termas con parque acuático, playas tranquilas, El Palmar y localidades seguras: guía de destinos de la costa del Uruguay para viajar con chicos por Entre Ríos.'
        },
        [LARROQUE]: {
            title: 'Larroque, Entre Ríos: localidad ferroviaria y rural',
            description:
                'Larroque queda en el sur de Entre Ríos, a unos 50 km de Gualeguaychú. Conocé el Museo de la Estación y el Paso Corralito, sobre el río Gualeguay.'
        }
    };

/** 2026 events that already took place, plus the ambiguous December one: never touched. */
const SKIPPED_EVENTS = [
    'fiesta-provincial-carrozas-nauticas-2026',
    'fiesta-de-ibicuy-2026',
    'expo-rural-colon-2026',
    'novembeer-concepcion-del-uruguay-2026',
    'fiesta-nacional-arroz-san-salvador-2026',
    'circuito-natacion-aguas-abiertas-rio-uruguay-2026',
    'fiesta-nacional-citricultura-concordia-2026'
] as const;

const length = (value: string): number => Array.from(value).length;

function larroqueFixtureSeo(): Record<string, unknown> {
    const fixture = JSON.parse(
        readFileSync(resolve(__dirname, `../../src/data/destination/${LARROQUE}.json`), 'utf8')
    ) as { readonly seo: Record<string, unknown> };
    return fixture.seo;
}

function sourceSeo(): Map<string, { readonly title: string; readonly description: string }> {
    return new Map([...CONFIRMED_EVENTS, ...ESTIMATED_EVENTS].map(({ slug, seo }) => [slug, seo]));
}

/** A live database before 0250: each row holds its first previous value plus a foreign key. */
function liveBefore(
    pick: (correction: SerpSeoCorrection) => string = (c) => c.previous[0] ?? ''
): Live {
    const live: Live = {
        destinations: new Map(),
        faqs: new Map(),
        posts: new Map(),
        events: new Map()
    };
    for (const correction of serpSeoCorrections) {
        const [map, id] =
            correction.kind === 'event'
                ? [live.events, correction.key]
                : correction.kind === 'post'
                  ? [live.posts, correction.key]
                  : [live.destinations, LARROQUE_ID];
        const row: Row = map.get(id) ?? { id, deletedAt: null, seo: { keywords: ['kept'] } };
        row.seo = { ...(row.seo as Record<string, unknown>), [correction.field]: pick(correction) };
        map.set(id, row);
    }
    return live;
}

function seoOf(map: Map<string, Row>, id: string): Record<string, unknown> {
    return map.get(id)?.seo as Record<string, unknown>;
}

describe('0250 HOS-3088 curated SERP texts: payload', () => {
    it('is a required, non-destructive, content-only migration', () => {
        expect(meta).toEqual({
            name: '0250-hos-3088-serp-curated',
            group: 'required',
            destructive: false,
            contentOnly: true
        });
    });

    it('rewrites exactly the approved titles and descriptions of 10 rows', () => {
        // Arrange
        const declared = Object.fromEntries(
            Object.keys(APPLIED).map((key) => [
                key,
                Object.fromEntries(
                    serpSeoCorrections
                        .filter((correction) => correction.key === key)
                        .map((correction) => [correction.field, correction.next])
                )
            ])
        );

        // Assert
        expect(serpSeoCorrections).toHaveLength(20);
        expect(declared).toEqual(APPLIED);
    });

    it('never touches a 2026 event', () => {
        const keys = new Set(serpSeoCorrections.map(({ key }) => key));
        for (const slug of SKIPPED_EVENTS) expect(keys.has(slug), slug).toBe(false);
        for (const { kind, key } of serpSeoCorrections) {
            if (kind === 'event') expect(key, key).toMatch(/-2027$/);
        }
    });

    it.each(Object.entries(APPLIED))('%s fits the search-result bounds', (_key, {
        title,
        description
    }) => {
        expect(length(title)).toBeLessThanOrEqual(60);
        expect(length(description)).toBeGreaterThanOrEqual(140);
        expect(length(description)).toBeLessThanOrEqual(160);
        expect(title.endsWith(BRAND_SUFFIX)).toBe(false);
    });

    it.each(Object.entries(APPLIED))('%s keeps the brand suffix within 60 characters', (key, {
        title
    }) => {
        // Larroque is the one title the owner's «localidad ferroviaria» wording pushes past
        // 60 with the suffix; the web then serves it without the brand, never cut.
        const branded = length(`${title}${BRAND_SUFFIX}`);
        if (key === LARROQUE) expect(branded).toBe(61);
        else expect(branded).toBeLessThanOrEqual(60);
    });

    it('describes no locality as «pueblo» and promises no reply time', () => {
        for (const { key, field, next } of serpSeoCorrections) {
            expect(next, `${key}.${field}`).not.toMatch(LOCALITY_WORDING);
            expect(next, `${key}.${field}`).not.toMatch(/24 horas/i);
        }
    });

    it('replaces only the text the events source still carries', () => {
        const sources = sourceSeo();
        for (const { kind, key, field, previous } of serpSeoCorrections) {
            if (kind !== 'event') continue;
            expect(previous, `${key}.${field}`).toEqual([sources.get(key)?.[field]]);
        }
    });

    it('carries the new Larroque texts in the baseline fixture (dual-write)', () => {
        const seo = larroqueFixtureSeo();
        expect({ title: seo.title, description: seo.description }).toEqual(APPLIED[LARROQUE]);
    });

    it('accepts both the production and the post-0239 Larroque wording', () => {
        const title = serpSeoCorrections.find(
            ({ key, field }) => key === LARROQUE && field === 'title'
        );
        expect(title?.previous).toEqual([
            'Larroque, Entre Ríos | Pueblo Ferroviario y Turismo Rural',
            'Larroque, Entre Ríos | Localidad Ferroviaria y Turismo Rural'
        ]);
    });

    it('never patches a missing or non-object seo value', () => {
        expect(
            buildSerpSeoPatch({ seo: null, corrections: serpSeoCorrections }).keysCorrected
        ).toBe(0);
        expect(
            buildSerpSeoPatch({ seo: ['x'], corrections: serpSeoCorrections }).keysCorrected
        ).toBe(0);
    });
});

describe('0250 HOS-3088 curated SERP texts: up()', () => {
    it('rewrites every row still holding a previous value, keeps other keys, then is idempotent', async () => {
        // Arrange
        const live = liveBefore();

        // Act
        const first = await up(buildCtx(live));
        const afterFirst = snapshot(live);
        const second = await up(buildCtx(live));

        // Assert
        expect(first.counts).toEqual({ seoKeysCorrected: 20, seoRowsUpdated: 10 });
        for (const [key, expected] of Object.entries(APPLIED)) {
            const map =
                key === LARROQUE
                    ? live.destinations
                    : key.endsWith('2027')
                      ? live.events
                      : live.posts;
            const seo = seoOf(map, key === LARROQUE ? LARROQUE_ID : key);
            expect({ title: seo.title, description: seo.description }, key).toEqual(expected);
            expect(seo.keywords, key).toEqual(['kept']);
        }
        expect(second.counts).toEqual({ seoKeysCorrected: 0, seoRowsUpdated: 0 });
        expect(snapshot(live)).toEqual(afterFirst);
    });

    it('rewrites Larroque from the post-0239 wording too', async () => {
        // Arrange
        const live = liveBefore((correction) => correction.previous.at(-1) ?? '');

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toEqual({ seoKeysCorrected: 20, seoRowsUpdated: 10 });
        const seo = seoOf(live.destinations, LARROQUE_ID);
        expect({ title: seo.title, description: seo.description }).toEqual(APPLIED[LARROQUE]);
    });

    it('leaves an edited key, a deleted row and a missing row alone', async () => {
        // Arrange
        const live = liveBefore();
        const playa = live.events.get('fiesta-nacional-playa-de-rio-2027') as Row;
        playa.seo = { ...(playa.seo as Record<string, unknown>), title: 'Editado a mano' };
        const deleted = live.events.get('carnaval-de-gualeguay-2027') as Row;
        deleted.deletedAt = new Date('2026-12-01T00:00:00.000Z');
        const deletedBefore = structuredClone(deleted);
        live.posts.delete('ruta-termal-entre-rios-siete-destinos');

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toEqual({ seoKeysCorrected: 15, seoRowsUpdated: 8 });
        expect(playa.seo).toMatchObject({
            title: 'Editado a mano',
            description: APPLIED['fiesta-nacional-playa-de-rio-2027']?.description
        });
        expect(deleted).toEqual(deletedBefore);
    });
});
