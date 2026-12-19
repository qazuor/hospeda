// turbo-inputs: package-internal (src and scripts/poi-pipeline/output both live in packages/seed)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { events, pointsOfInterest, posts } from '@repo/db/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
    meta,
    type StaleFactFix,
    staleFactFixes,
    up
} from '../../src/data-migrations/0240-hos-3151-stale-facts';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const POSTS_DIR = path.join(SRC, 'data-migrations/data/real-blog-posts');
const dialect = new PgDialect();

/**
 * The exact fragments 0240 must carry, written out by hand and deliberately NOT derived from the
 * payload: the parity tests below are generated from the payload, so deleting a fragment there
 * would silently delete its test too.
 */
const EXPECTED_FRAGMENTS: readonly StaleFactFix[] = [
    {
        table: 'posts',
        key: 'vacaciones-invierno-costa-del-uruguay',
        field: 'content',
        from: '**Chajarí**, capital de la citricultura, tiene termas',
        to: '**Chajarí**, ciudad citrícola, tiene termas'
    },
    {
        table: 'posts',
        key: 'ruta-termal-entre-rios-siete-destinos',
        field: 'content',
        from: 'y la Fiesta Nacional de la Citricultura completan la propuesta',
        to: 'y la Fiesta Provincial de la Citricultura completan la propuesta'
    },
    {
        table: 'posts',
        key: 'sabores-de-la-costa-del-uruguay',
        field: 'content',
        from: 'La *Fiesta Nacional de la Citricultura* en Chajarí celebra cada año esta tradición.',
        to: 'La *Fiesta Provincial de la Citricultura* en Chajarí y la *Fiesta Nacional de la Citricultura* en Concordia celebran cada año esta tradición.'
    },
    {
        table: 'posts',
        key: 'como-llegar-costa-del-uruguay',
        field: 'content',
        from: 'pero **Concordia** y **Paraná** cuentan con aeropuertos con vuelos de cabotaje, útiles si venís de lejos y querés ahorrar horas de ruta.',
        to: 'pero **Paraná** cuenta con un aeropuerto con vuelos de cabotaje, útil si venís de lejos y querés ahorrar horas de ruta.'
    },
    {
        table: 'pointsOfInterest',
        key: 'cooperativa_arrocera',
        field: 'description',
        from: 'reconocida como la primera cooperativa arrocera de América Latina',
        to: 'reconocida como una de las primeras cooperativas arroceras de América Latina'
    },
    {
        table: 'pointsOfInterest',
        key: 'museo_del_arroz',
        field: 'description',
        from: 'Museo único en su tipo en la Argentina, instalado en la antigua comisaría',
        to: 'Museo instalado en la antigua comisaría'
    },
    {
        table: 'pointsOfInterest',
        key: 'primera_administracion_colonia',
        field: 'description',
        from: 'de la primera colonia agrícola y con el circuito',
        to: 'de la colonia agrícola de San José y con el circuito'
    },
    {
        table: 'pointsOfInterest',
        key: 'parroquia_nuestra_senora_dolores',
        field: 'description',
        from: 'Templo mandado construir en 1887 por',
        to: 'Templo mandado construir alrededor de 1887 por'
    },
    {
        table: 'destinations',
        key: '009-destination-san-jose',
        field: 'summary',
        from: 'Primera colonia agrícola organizada de Argentina (1857), fundada',
        to: 'Una de las primeras colonias agrícolas organizadas de Argentina (1857), fundada'
    },
    {
        table: 'destinations',
        key: '009-destination-san-jose',
        field: 'seo.title',
        from: 'San José Entre Ríos - Primera colonia agrícola suiza',
        to: 'San José Entre Ríos - Colonia agrícola suiza de 1857'
    },
    {
        table: 'events',
        key: 'liebig-rural-tour-2026',
        field: 'description',
        from: 'construida en torno a la fábrica de extracto de carne más grande del mundo en su momento',
        to: 'construida en torno a una histórica fábrica de extracto de carne'
    },
    {
        table: 'events',
        key: 'liebig-rural-tour-2026',
        field: 'description',
        from: 'en el predio conocido históricamente como "la cocina más grande del mundo".',
        to: 'en el predio del antiguo frigorífico.'
    }
] as unknown as readonly StaleFactFix[];

const POI_PIPELINE_OUTPUT = path.join(SRC, '../scripts/poi-pipeline/output');

const BLOG_FILES: Readonly<Record<string, string>> = {
    'vacaciones-invierno-costa-del-uruguay': '01-vacaciones-invierno-costa-del-uruguay.json',
    'ruta-termal-entre-rios-siete-destinos': '02-ruta-termal-entre-rios.json',
    'sabores-de-la-costa-del-uruguay': '09-sabores-de-la-costa-del-uruguay.json',
    'como-llegar-costa-del-uruguay': '10-como-llegar-costa-del-uruguay.json'
};
const POI_FILES: Readonly<Record<string, string>> = {
    cooperativa_arrocera: '282-point-of-interest-cooperativa_arrocera.json',
    museo_del_arroz: '531-point-of-interest-museo_del_arroz.json',
    primera_administracion_colonia: '729-point-of-interest-primera_administracion_colonia.json',
    parroquia_nuestra_senora_dolores: '611-point-of-interest-parroquia_nuestra_senora_dolores.json'
};

function readJson<T>(file: string): T {
    return JSON.parse(readFileSync(file, 'utf-8')) as T;
}

const EVENT_SOURCE = readFileSync(
    path.join(SRC, 'data-migrations/0028-add-estimated-events-entre-rios.ts'),
    'utf-8'
);

/** Event rows have no fixture baseline (0027/0028 are the only source): rebuild a description around the fragments. */
function eventSeeded(key: string): string {
    const froms = staleFactFixes.filter((f) => f.table === 'events' && f.key === key);
    return `Intro del evento. ${froms.map((f) => f.from).join(' Texto intermedio. ')} Cierre.`;
}

/** What the migrated event description must read. */
function eventExpected(key: string): string {
    return staleFactFixes
        .filter((f) => f.table === 'events' && f.key === key)
        .reduce((v, f) => v.split(f.from).join(f.to), eventSeeded(key));
}

/** The corrected text the baseline fixtures carry for one fix target. */
function baselineValue(fix: StaleFactFix): string {
    if (fix.table === 'events') return eventExpected(fix.key);
    if (fix.table === 'posts') {
        const file = BLOG_FILES[fix.key];
        if (!file) throw new Error(`No blog file for ${fix.key}`);
        return readJson<{ content: string }>(path.join(POSTS_DIR, file)).content;
    }
    if (fix.table === 'pointsOfInterest') {
        const file = POI_FILES[fix.key];
        if (!file) throw new Error(`No POI file for ${fix.key}`);
        return readJson<{ description: string }>(path.join(SRC, 'data/pointOfInterest', file))
            .description;
    }
    const destination = readJson<{ summary: string; seo: { title: string } }>(
        path.join(SRC, 'data/destination', `${fix.key}.json`)
    );
    return fix.field === 'summary' ? destination.summary : destination.seo.title;
}

/** Rebuilds the text a live DB was seeded with, by undoing this migration's fragments. */
function seededValue(table: string, key: string, field: string): string {
    if (table === 'events') return eventSeeded(key);
    const fixes = staleFactFixes.filter(
        (fix) => fix.table === table && fix.key === key && fix.field === field
    );
    const [first] = fixes;
    if (!first) throw new Error(`No fixes for ${table}/${key}/${field}`);
    return fixes.reduce((v, fix) => v.split(fix.to).join(fix.from), baselineValue(first));
}

describe('HOS-3151 stale facts: payload contents', () => {
    it('carries exactly the expected fragments', () => {
        // Assert
        expect(staleFactFixes).toHaveLength(EXPECTED_FRAGMENTS.length);
        for (const expected of EXPECTED_FRAGMENTS) {
            expect(
                staleFactFixes.find(
                    (fix) =>
                        fix.table === expected.table &&
                        fix.key === expected.key &&
                        fix.field === expected.field &&
                        fix.from === expected.from
                ),
                `missing ${expected.table}/${expected.key}/${expected.field}: ${expected.from}`
            ).toEqual(expected);
        }
    });

    it('carries the San Justo parish fix with its exact from/to', () => {
        // Assert
        expect(
            staleFactFixes.filter(
                (fix) =>
                    fix.table === 'pointsOfInterest' &&
                    fix.key === 'parroquia_nuestra_senora_dolores'
            )
        ).toEqual([
            {
                table: 'pointsOfInterest',
                key: 'parroquia_nuestra_senora_dolores',
                field: 'description',
                from: 'Templo mandado construir en 1887 por',
                to: 'Templo mandado construir alrededor de 1887 por'
            }
        ]);
    });
});

describe('HOS-3151 stale facts: baseline parity', () => {
    it('is a non-destructive required migration with work to do', () => {
        // Assert
        expect(meta).toEqual({
            name: '0240-hos-3151-stale-facts',
            group: 'required',
            destructive: false,
            contentOnly: true
        });
        expect(staleFactFixes.length).toBeGreaterThan(0);
    });

    it.each(
        staleFactFixes.map(
            (fix) => [`${fix.table}/${fix.key}/${fix.field}: ${fix.to}`, fix] as const
        )
    )('carries the corrected fragment in the baseline (%s)', (_label, fix) => {
        // Arrange
        const value = baselineValue(fix);

        // Assert
        expect(value).toContain(fix.to);
        expect(value).not.toContain(fix.from);
        // A replacement that re-contains its own source would match again on a re-run.
        expect(fix.to).not.toContain(fix.from);
    });

    it.each(
        staleFactFixes
            .filter((fix) => fix.table === 'events')
            .map((fix) => [`${fix.key}: ${fix.from}`, fix] as const)
    )('matches the text 0028 wrote for the event, with no fixture baseline (%s)', (_label, fix) => {
        // Assert: the frozen "from" is exactly what live databases hold from 0028
        expect(EVENT_SOURCE).toContain(fix.from);
        expect(fix.to).not.toContain('más grande del mundo');
        expect(fix.to).not.toContain(fix.from);
    });

    it('keeps every touched baseline file (blog, POIs, demo posts, Chajarí stays, destination) free of the removed claims', () => {
        // Arrange
        const files = [
            ...Object.values(BLOG_FILES).map((f) => path.join(POSTS_DIR, f)),
            ...Object.values(POI_FILES).map((f) => path.join(SRC, 'data/pointOfInterest', f)),
            ...Object.keys(POI_FILES).map((slug) => path.join(POI_PIPELINE_OUTPUT, `${slug}.json`)),
            ...[
                '001-tourism-destinos-imperdibles-entre-rios.json',
                '008-events-eventos-culturales-concordia-agenda.json',
                '009-culture-museos-y-patrimonio-cultural-de-entre-rios.json',
                '010-festivals-festivales-de-musica-y-arte-en-entre-rios.json',
                '018-general-guia-completa-para-visitar-entre-rios.json'
            ].map((f) => path.join(SRC, 'data/post', f)),
            ...[
                '001-accommodation-chajari-cabin-retiro-soleado-cabana-chajari.json',
                '003-accommodation-chajari-country-house-sendero-natural-country-house-chajari.json'
            ].map((f) => path.join(SRC, 'data/accommodation/chajari', f)),
            path.join(SRC, 'data/destination/009-destination-san-jose.json')
        ];
        const forbidden = [
            'Fiesta Nacional de la Citricultura* en Chajarí',
            'Fiesta Nacional de la Citricultura (Chajarí y Concordia)',
            'Su Fiesta Nacional de la Citricultura, en mayo',
            'capital de la citricultura, tiene',
            'primera cooperativa arrocera',
            'único en su tipo',
            "Capital Nacional de la Citricultura'",
            'cocina más grande del mundo',
            'vuelos diarios al aeropuerto',
            'aeropuerto con servicios reducidos',
            'hay aeropuerto, pero',
            'Bien Industrial de la Nación',
            'Primera colonia agrícola',
            'mandado construir en 1887',
            'primera colonia agrícola y con'
        ];

        // Act
        const texts = files.map((file) => [path.basename(file), readFileSync(file, 'utf-8')]);

        // Assert
        expect(texts.length).toBe(files.length);
        for (const [name, text] of texts) {
            for (const claim of forbidden) {
                expect(text, `${name} still has: ${claim}`).not.toContain(claim);
            }
        }
    });
});

interface Rows {
    readonly events: Map<string, { description: string }>;
    readonly posts: Map<string, { content: string }>;
    readonly pois: Map<string, { description: string; descriptionI18n: { es: string } }>;
    readonly destinations: Map<
        string,
        { summary: string; seo: { title: string; description: string } }
    >;
}

function seedRows(): Rows {
    const rows: Rows = {
        events: new Map(),
        posts: new Map(),
        pois: new Map(),
        destinations: new Map()
    };
    for (const fix of staleFactFixes) {
        if (fix.table === 'events') {
            rows.events.set(fix.key, { description: eventSeeded(fix.key) });
        } else if (fix.table === 'posts') {
            rows.posts.set(fix.key, { content: seededValue('posts', fix.key, 'content') });
        } else if (fix.table === 'pointsOfInterest') {
            const description = seededValue('pointsOfInterest', fix.key, 'description');
            rows.pois.set(fix.key, { description, descriptionI18n: { es: description } });
        } else {
            const id = deterministicFixtureId({ seedKey: `destination:${fix.key}` });
            rows.destinations.set(id, {
                summary: seededValue('destinations', fix.key, 'summary'),
                seo: {
                    title: seededValue('destinations', fix.key, 'seo.title'),
                    description: 'untouched seo description'
                }
            });
        }
    }
    return rows;
}

/** In-memory stand-in for the drizzle calls 0240 makes, evaluating the params it sends. */
function buildCtx(rows: Rows) {
    const audit = new Map<string, string>();
    const writes: string[] = [];
    const lookup = (table: unknown, key: string) =>
        table === posts
            ? rows.posts.get(key)
            : table === events
              ? rows.events.get(key)
              : table === pointsOfInterest
                ? rows.pois.get(key)
                : rows.destinations.get(key);
    const select = () => ({
        from: (table: unknown) => ({
            where: (condition: SQL) => ({
                limit: async () => {
                    const [key] = dialect.sqlToQuery(condition).params as string[];
                    const row = lookup(table, String(key));
                    return row ? [structuredClone(row)] : [];
                }
            })
        })
    });
    const update = vi.fn((table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
            where: (condition: SQL) => ({
                returning: async () => {
                    const params = dialect.sqlToQuery(condition).params as unknown[];
                    const key = String(params[0]);
                    const guard = params[params.length - 1];
                    const row = lookup(table, key) as Record<string, unknown> | undefined;
                    if (!row) return [];
                    const setSql = (v: unknown) => dialect.sqlToQuery(v as SQL).params;
                    if ('content' in values) {
                        if (row.content !== guard) return [];
                        row.content = values.content;
                    } else if ('summary' in values) {
                        if (row.summary !== guard) return [];
                        row.summary = values.summary;
                    } else if ('description' in values) {
                        if (row.description !== guard) return [];
                        row.description = values.description;
                    } else if ('descriptionI18n' in values) {
                        const i18n = row.descriptionI18n as { es: string };
                        if (i18n.es !== guard) return [];
                        i18n.es = String(setSql(values.descriptionI18n)[1]);
                    } else if ('seo' in values) {
                        const seo = row.seo as { title: string };
                        if (seo.title !== guard) return [];
                        seo.title = String(setSql(values.seo)[1]);
                    } else {
                        throw new Error('Unexpected update');
                    }
                    audit.set(`${key}`, String(values.updatedById));
                    writes.push(key);
                    return [{ id: key }];
                }
            })
        })
    }));
    const ctx = {
        db: { select, update },
        actor: { id: 'migration-actor' },
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
    return { ctx, update, writes, audit };
}

function expectBaseline(rows: Rows) {
    for (const [slug, row] of rows.events) expect(row.description).toBe(eventExpected(slug));
    for (const [slug, row] of rows.posts) {
        const fix = staleFactFixes.find((f) => f.table === 'posts' && f.key === slug);
        if (!fix) throw new Error(slug);
        expect(row.content).toBe(baselineValue(fix));
    }
    for (const [slug, row] of rows.pois) {
        const fix = staleFactFixes.find((f) => f.table === 'pointsOfInterest' && f.key === slug);
        if (!fix) throw new Error(slug);
        expect(row.description).toBe(baselineValue(fix));
        expect(row.descriptionI18n.es).toBe(baselineValue(fix));
    }
    for (const [id, row] of rows.destinations) {
        const summaryFix = staleFactFixes.find(
            (f) =>
                f.table === 'destinations' &&
                f.field === 'summary' &&
                deterministicFixtureId({ seedKey: `destination:${f.key}` }) === id
        );
        const titleFix = staleFactFixes.find(
            (f) => f.table === 'destinations' && f.field === 'seo.title'
        );
        if (!summaryFix || !titleFix) throw new Error(id);
        expect(row.summary).toBe(baselineValue(summaryFix));
        expect(row.seo.title).toBe(baselineValue(titleFix));
        expect(row.seo.description).toBe('untouched seo description');
    }
}

describe('HOS-3151 stale facts: up()', () => {
    it('brings seeded rows to exactly the baseline text', async () => {
        // Arrange
        const rows = seedRows();
        const { ctx, audit } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        expectBaseline(rows);
        expect(result.counts).toEqual({ fragmentsUpdated: staleFactFixes.length });
        expect([...audit.values()].every((id) => id === 'migration-actor')).toBe(true);
    });

    it('writes nothing on a second run', async () => {
        // Arrange
        const rows = seedRows();
        await up(buildCtx(rows).ctx);
        const { ctx, update } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ fragmentsUpdated: 0 });
    });

    it('does not overwrite a value an operator already edited', async () => {
        // Arrange
        const rows = seedRows();
        const edited = 'Texto reescrito por el equipo editorial.';
        const post = rows.posts.get('sabores-de-la-costa-del-uruguay');
        const poi = rows.pois.get('museo_del_arroz');
        const event = rows.events.get('liebig-rural-tour-2026');
        if (!post || !poi || !event) throw new Error('Missing rows');
        event.description = edited;
        post.content = edited;
        poi.description = edited;
        poi.descriptionI18n.es = edited;

        // Act
        await up(buildCtx(rows).ctx);

        // Assert
        expect(event.description).toBe(edited);
        expect(post.content).toBe(edited);
        expect(poi.description).toBe(edited);
        expect(poi.descriptionI18n.es).toBe(edited);
    });

    it('fixes the old fragment inside a partially edited text and keeps the rest of the edit', async () => {
        // Arrange
        const rows = seedRows();
        const slug = 'ruta-termal-entre-rios-siete-destinos';
        const post = rows.posts.get(slug);
        const fix = staleFactFixes.find((f) => f.table === 'posts' && f.key === slug);
        if (!post || !fix) throw new Error('Missing row');
        post.content = `Nota del editor. ${post.content} Texto agregado.`;

        // Act
        await up(buildCtx(rows).ctx);

        // Assert
        expect(post.content).toBe(`Nota del editor. ${baselineValue(fix)} Texto agregado.`);
    });

    it('skips rows that do not exist in the target database', async () => {
        // Arrange
        const { ctx, update } = buildCtx({
            events: new Map(),
            posts: new Map(),
            pois: new Map(),
            destinations: new Map()
        });

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ fragmentsUpdated: 0 });
    });
});

describe('HOS-3151 stale facts: fresh database (baseline-stamp leaves 0240 pending)', () => {
    it('only the event needs fixing: every baseline-corrected row is a no-op', async () => {
        // Arrange: posts, POIs and the destination already hold the corrected baseline text;
        // the event holds what content-only 0028 just wrote.
        const rows: Rows = {
            events: new Map(),
            posts: new Map(),
            pois: new Map(),
            destinations: new Map()
        };
        for (const fix of staleFactFixes) {
            if (fix.table === 'events') {
                rows.events.set(fix.key, { description: eventSeeded(fix.key) });
            } else if (fix.table === 'posts') {
                rows.posts.set(fix.key, { content: baselineValue(fix) });
            } else if (fix.table === 'pointsOfInterest') {
                const description = baselineValue(fix);
                rows.pois.set(fix.key, { description, descriptionI18n: { es: description } });
            } else {
                rows.destinations.set(
                    deterministicFixtureId({ seedKey: `destination:${fix.key}` }),
                    {
                        summary: readJson<{ summary: string }>(
                            path.join(SRC, 'data/destination', `${fix.key}.json`)
                        ).summary,
                        seo: {
                            title: readJson<{ seo: { title: string } }>(
                                path.join(SRC, 'data/destination', `${fix.key}.json`)
                            ).seo.title,
                            description: 'untouched seo description'
                        }
                    }
                );
            }
        }
        const eventFixes = staleFactFixes.filter((fix) => fix.table === 'events');
        const { ctx, writes } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        expect(writes).toEqual(['liebig-rural-tour-2026']);
        expect(rows.events.get('liebig-rural-tour-2026')?.description).toBe(
            eventExpected('liebig-rural-tour-2026')
        );
        expect(result.counts).toEqual({ fragmentsUpdated: eventFixes.length });
    });
});
