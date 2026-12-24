// turbo-inputs: package-internal (src/data and data-migrations/data live in packages/seed)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
    localityFeatureFixes,
    localityPoiFixes,
    meta,
    up
} from '../../src/data-migrations/0252-hos-3220-locality-wording';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const POI_DIR = path.join(SRC, 'data/pointOfInterest');
const dialect = new PgDialect();

type Json = Record<string, unknown>;

const CAMEL: Readonly<Record<string, string>> = {
    description_i18n: 'descriptionI18n'
};

/**
 * Hand-written phrases the migration must carry, deliberately NOT derived from the payload, so
 * deleting one there fails here.
 */
const EXPECTED_POI = [
    ['parroquia', 'description', 'templo católico del pueblo', 'templo católico de la localidad'],
    [
        'colegio_nicolas_mugherli',
        'description',
        'identidad fundacional del pueblo',
        'identidad fundacional de la localidad'
    ],
    ['gruta_santa_rita', 'description', 'ingreso al pueblo', 'ingreso a la localidad'],
    [
        'plaza_general_san_martin',
        'description',
        'Plaza principal del pueblo',
        'Plaza principal de la localidad'
    ],
    ['sendero_ubajay_palmar', 'description', 'conecta el pueblo con', 'conecta la localidad con'],
    [
        'antigua_estacion_ferrocarril',
        'description',
        'desarrollo del pueblo industrial',
        'desarrollo de la localidad industrial'
    ],
    [
        'biblioteca_fabrica_colon',
        'description',
        'historia del pueblo industrial',
        'historia de la localidad industrial'
    ],
    ['arroyo_martinez_localidad', 'keywords', 'pueblo isleño', 'localidad isleña']
] as const;

function readPoi(slug: string): Json {
    const file = readdirSync(POI_DIR).find((name) =>
        name.endsWith(`-point-of-interest-${slug}.json`)
    );
    return JSON.parse(readFileSync(path.join(POI_DIR, String(file)), 'utf-8')) as Json;
}

/** Row as the seed inserted it BEFORE this migration: the baseline with every fix reverted. */
function oldPoiRow(slug: string): Json {
    const fixes = localityPoiFixes.filter((fix) => fix.slug === slug);
    const revert = (text: string, field: string) =>
        fixes
            .filter((fix) => fix.field === field)
            .reduce((current, fix) => current.split(fix.to).join(fix.from), text);
    const fixture = readPoi(slug);
    const i18n = fixture.descriptionI18n as Record<string, string | null>;
    return {
        slug,
        description: revert(String(fixture.description), 'description'),
        descriptionI18n: {
            ...i18n,
            es: revert(String(i18n.es), 'description')
        },
        keywords: (fixture.keywords as string[]).map((keyword) => revert(keyword, 'keywords')),
        deletedAt: null
    };
}

function oldFeatureRow(): Json {
    const fixture = JSON.parse(
        readFileSync(path.join(SRC, 'data/feature/006-feature-central_area.json'), 'utf-8')
    ) as { description: Record<string, string> };
    const revert = (text: string) =>
        localityFeatureFixes.reduce((current, fix) => current.split(fix.to).join(fix.from), text);
    return {
        slug: 'central_area',
        description: Object.fromEntries(
            Object.entries(fixture.description).map(([locale, text]) => [locale, revert(text)])
        ),
        deletedAt: null
    };
}

interface State {
    pointsOfInterest: Map<string, Json>;
    features: Map<string, Json>;
}

function buildState(): State {
    const slugs = [...new Set(localityPoiFixes.map((fix) => fix.slug))];
    return {
        pointsOfInterest: new Map(slugs.map((slug) => [slug, oldPoiRow(slug)])),
        features: new Map([['central_area', oldFeatureRow()]])
    };
}

/**
 * In-memory stand-in for the drizzle calls the migration makes. Each write evaluates the guards
 * it receives (`col = $n`, `col = $n::jsonb`, `col = ARRAY[...]::text[]`) against the stored row.
 */
function buildCtx(state: State, afterRead?: (table: string, row: Json) => void) {
    const rowsOf = (table: PgTable) =>
        getTableName(table) === 'features' ? state.features : state.pointsOfInterest;
    const select = () => ({
        from: (table: PgTable) => ({
            where: (condition: SQL) => ({
                limit: async () => {
                    const [key] = dialect.sqlToQuery(condition).params as string[];
                    const row = rowsOf(table).get(String(key));
                    if (!row) return [];
                    const read = structuredClone(row);
                    afterRead?.(getTableName(table), row);
                    return [read];
                }
            })
        })
    });
    const update = vi.fn((table: PgTable) => ({
        set: (values: Json & { updatedById: string }) => ({
            where: (condition: SQL) => ({
                returning: async () => {
                    const { sql: text, params } = dialect.sqlToQuery(condition);
                    const [key] = params as string[];
                    const row = rowsOf(table).get(String(key));
                    if (!row) return [];
                    for (const m of text.matchAll(/"(\w+)" = \$(\d+)(::jsonb)?/g)) {
                        const column = CAMEL[m[1] ?? ''] ?? m[1] ?? '';
                        if (column === 'slug') continue;
                        const param = params[Number(m[2]) - 1];
                        if (row[column] === null || row[column] === undefined) return [];
                        const expected = m[3] ? JSON.parse(String(param)) : param;
                        if (!isDeepStrictEqual(row[column], expected)) return [];
                    }
                    const array = /"keywords" = ARRAY\[(.*?)\]::text\[\]/.exec(text);
                    if (array) {
                        const count = (array[1] ?? '').split(',').length;
                        const expected = (params as string[]).slice(1, 1 + count);
                        if (!isDeepStrictEqual(row.keywords, expected)) return [];
                    }
                    const { updatedAt: _at, ...changes } = values;
                    Object.assign(row, structuredClone(changes));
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
    return { ctx, update };
}

describe('HOS-3220 locality wording: payload contents', () => {
    it('is a non-destructive required migration, so the production gate never blocks a batch', () => {
        // Assert
        expect(meta).toEqual({
            name: '0252-hos-3220-locality-wording',
            group: 'required',
            destructive: false
        });
    });

    it('carries the hand-written POI fragments and the central_area feature', () => {
        // Assert
        for (const [slug, field, from, to] of EXPECTED_POI) {
            expect(localityPoiFixes).toContainEqual({ slug, field, from, to });
        }
        expect(localityFeatureFixes).toEqual([
            {
                slug: 'central_area',
                from: 'centro de la ciudad o pueblo',
                to: 'centro de la ciudad o la localidad'
            }
        ]);
    });

    it('touches thirteen points of interest, one fragment each', () => {
        // Assert
        expect(localityPoiFixes).toHaveLength(13);
        expect(new Set(localityPoiFixes.map((fix) => fix.slug)).size).toBe(13);
    });
});

describe('HOS-3220 locality wording: baseline parity', () => {
    it.each(
        localityPoiFixes.map((fix) => [`${fix.slug} ${fix.field}: ${fix.to}`, fix] as const)
    )('carries the corrected fragment in the baseline (%s)', (_label, fix) => {
        // Arrange
        const poi = readPoi(fix.slug);
        const text =
            fix.field === 'keywords'
                ? (poi.keywords as string[]).join('|')
                : `${poi.description}|${(poi.descriptionI18n as Record<string, string>).es}`;

        // Assert
        expect(text).toContain(fix.to);
        expect(text).not.toContain(fix.from);
        expect(fix.to).not.toContain(fix.from);
    });

    it('carries the corrected feature description in es, en and pt', () => {
        // Arrange
        const feature = JSON.parse(
            readFileSync(path.join(SRC, 'data/feature/006-feature-central_area.json'), 'utf-8')
        ) as { description: Record<string, string> };

        // Assert
        for (const text of Object.values(feature.description)) {
            expect(text).toContain('centro de la ciudad o la localidad');
            expect(text).not.toMatch(/pueblo/i);
        }
    });
});

describe('HOS-3220 locality wording: up()', () => {
    it('rewrites every fragment on a database seeded with the old wording and makes it equal to the baseline', async () => {
        // Arrange
        const state = buildState();
        const { ctx } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(result.counts).toEqual({ poiFragmentsUpdated: 13, featureFragmentsUpdated: 1 });
        for (const [slug, row] of state.pointsOfInterest) {
            const fixture = readPoi(slug);
            expect(row.description).toBe(fixture.description);
            expect((row.descriptionI18n as Json).es).toBe((fixture.descriptionI18n as Json).es);
            expect(row.keywords).toEqual(fixture.keywords);
            expect(row.updatedById).toBe('migration-actor');
        }
        const feature = JSON.parse(
            readFileSync(path.join(SRC, 'data/feature/006-feature-central_area.json'), 'utf-8')
        ) as { description: unknown };
        expect(state.features.get('central_area')?.description).toEqual(feature.description);
    });

    it('changes nothing on a second run', async () => {
        // Arrange
        const state = buildState();
        await up(buildCtx(state).ctx);
        const { ctx, update } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(result.counts).toEqual({ poiFragmentsUpdated: 0, featureFragmentsUpdated: 0 });
        expect(update).not.toHaveBeenCalled();
    });

    it('does nothing on a fresh database, where the baseline already carries the new text', async () => {
        // Arrange
        const state: State = {
            pointsOfInterest: new Map(
                [...new Set(localityPoiFixes.map((fix) => fix.slug))].map((slug) => {
                    const fixture = readPoi(slug);
                    return [slug, { ...fixture, deletedAt: null }];
                })
            ),
            features: new Map()
        };
        const { ctx, update } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(result.counts).toEqual({ poiFragmentsUpdated: 0, featureFragmentsUpdated: 0 });
        expect(update).not.toHaveBeenCalled();
    });

    it('keeps an operator edit: a description rewritten by hand is not found and not overwritten', async () => {
        // Arrange
        const state = buildState();
        const parroquia = state.pointsOfInterest.get('parroquia') as Json;
        parroquia.description = 'Texto reescrito por un editor.';
        parroquia.descriptionI18n = { es: 'Texto reescrito por un editor.', en: null, pt: null };
        const { ctx } = buildCtx(state);

        // Act
        await up(ctx);

        // Assert
        expect(parroquia.description).toBe('Texto reescrito por un editor.');
        expect((parroquia.descriptionI18n as Json).es).toBe('Texto reescrito por un editor.');
    });

    it('skips a row an editor changed between the read and the write', async () => {
        // Arrange
        const state = buildState();
        const { ctx } = buildCtx(state, (table, row) => {
            if (table === 'features') {
                row.description = { es: 'otro', en: 'other', pt: 'outro' };
            }
        });

        // Act
        const result = await up(ctx);

        // Assert
        expect(result.counts?.featureFragmentsUpdated).toBe(0);
        expect(state.features.get('central_area')?.description).toEqual({
            es: 'otro',
            en: 'other',
            pt: 'outro'
        });
    });

    it('ignores a missing or soft-deleted row without failing', async () => {
        // Arrange
        const state = buildState();
        state.pointsOfInterest.delete('parroquia');
        state.features.clear();
        const { ctx } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(result.counts).toEqual({ poiFragmentsUpdated: 12, featureFragmentsUpdated: 0 });
    });
});
