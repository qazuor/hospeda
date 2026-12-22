// turbo-inputs: package-internal (src/data/post and src/data/destination live in packages/seed)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { computeTranslationSourceHash } from '@repo/service-core';
import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { up as up0248 } from '../../src/data-migrations/0248-hos-3187-example-post-facts';
import {
    destinationSummaryFixes,
    meta,
    type PostFactFix,
    postFactFixes,
    up
} from '../../src/data-migrations/0249-hos-3193-example-post-facts';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';
import snapshot from './__fixtures__/0249-hos-3193-staging-snapshot.json';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const POSTS_DIR = path.join(SRC, 'data/post');
const LIEBIG_FILE = path.join(SRC, 'data/destination/007-destination-liebig.json');
const LIEBIG_ID = deterministicFixtureId({ seedKey: 'destination:007-destination-liebig' });
const dialect = new PgDialect();

type Json = Record<string, unknown>;
type PostRow = { content: string; summary: string; seo: Json | null; media: Json | null };
type DestinationRow = { summary: string; summaryI18n: Json | null; translationMeta: Json | null };

/**
 * The factual fragments 0249 must carry, written out by hand and deliberately NOT derived from
 * the payload, so deleting one there fails here. The «pueblo» wording fragments are covered by
 * the staging-snapshot test and by `test/example/example-posts-facts.guard.test.ts`.
 */
const EXPECTED_FACT_FRAGMENTS: readonly Omit<PostFactFix, 'field'>[] = [
    {
        key: 'destinos-imperdibles-entre-rios-2024',
        from: 'Fue la capital de la Confederación Argentina entre 1854 y 1861 y conserva la huella de esa época. Universidad histórica (la segunda más antigua del país), Casa de Andrés Lamas,',
        to: 'Fue capital de Entre Ríos (1860-1883) y escenario del Pronunciamiento de Urquiza de 1851. Conserva la huella de esa época. Colegio del Uruguay (fundado en 1849), Casa de Andrés Lamas,'
    },
    {
        key: 'museos-y-patrimonio-cultural-de-entre-rios',
        from: 'antigua casona con curaduría sobre la fundación de la primera capital de la Confederación.',
        to: 'antigua casona con curaduría sobre la historia de la ciudad.'
    },
    {
        key: 'eventos-culturales-concordia-agenda-2024',
        from: '**Festival Nacional de la Citricultura**',
        to: '**Fiesta Nacional de la Citricultura**'
    },
    {
        key: 'eventos-culturales-concordia-agenda-2024',
        from: 'temporales. Recibe más de 15.000 visitantes anuales y organiza talleres',
        to: 'temporales. Organiza talleres'
    },
    {
        key: 'eventos-culturales-concordia-agenda-2024',
        from: 'Con distancias de 5k, 10k y 21k, más de 1.000 corredores recorren plantaciones cítricas',
        to: 'Con distancias de 5k, 10k y 21k, el recorrido atraviesa plantaciones cítricas'
    },
    {
        key: 'guia-completa-para-visitar-entre-rios',
        from: 'Aeroparque). Desde Buenos Aires, varias empresas ofrecen vuelos chárter en temporada para Colón y Federación.',
        to: 'Aeroparque).'
    }
];

/** Claims staging serves today that no migrated row may keep. */
const REMOVED_CLAIMS = [
    'capital de la Confederación',
    'segunda más antigua',
    'Festival Nacional de la Citricultura',
    'más de 15.000 visitantes',
    'más de 1.000 corredores',
    'chárter',
    'Bien Industrial de la Nación'
] as const;

const postFiles = new Map(
    readdirSync(POSTS_DIR)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
            const post = JSON.parse(readFileSync(path.join(POSTS_DIR, file), 'utf-8')) as {
                slug: string;
            } & PostRow;
            return [post.slug, post] as const;
        })
);

function baselinePost(slug: string): PostRow {
    const post = postFiles.get(slug);
    if (!post) throw new Error(`No post fixture for ${slug}`);
    return post;
}

function baselineLiebig(): DestinationRow {
    return JSON.parse(readFileSync(LIEBIG_FILE, 'utf-8')) as DestinationRow;
}

/** The text of a post field, jsonb fields serialized. */
function fieldText(row: PostRow, field: PostFactFix['field']): string {
    const value = row[field];
    return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Staging rows as frozen on 2026-12-22, before 0248 and 0249 ran there. */
function stagingState(): State {
    const state: State = { posts: new Map(), destinations: new Map() };
    for (const { slug, ...row } of structuredClone(snapshot.posts)) {
        state.posts.set(slug, row as PostRow);
    }
    const [liebig] = structuredClone(snapshot.destinations);
    if (!liebig) throw new Error('Missing Liebig snapshot');
    const { seedKey: _seedKey, ...row } = liebig;
    state.destinations.set(LIEBIG_ID, row as DestinationRow);
    return state;
}

interface State {
    posts: Map<string, PostRow>;
    destinations: Map<string, DestinationRow>;
}

const CAMEL: Readonly<Record<string, string>> = {
    summary_i18n: 'summaryI18n',
    translation_meta: 'translationMeta'
};

/**
 * In-memory stand-in for the drizzle calls 0248 and 0249 make. Each write evaluates the
 * guards it receives (`col = $n`, `col = $n::jsonb`, `col is null`) against the stored row.
 * `afterRead` runs right after a row is read, to simulate another process editing it between
 * the read and the conditional write.
 */
function buildCtx(state: State, afterRead?: (table: string, row: Json) => void) {
    const audit: string[] = [];
    const rowsOf = (table: PgTable) =>
        (getTableName(table) === 'posts' ? state.posts : state.destinations) as Map<string, Json>;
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
                        if (column === 'slug' || column === 'id') continue;
                        const param = params[Number(m[2]) - 1];
                        // As in SQL, `col = anything` is never true while `col` is NULL.
                        if (row[column] === null || row[column] === undefined) return [];
                        const expected = m[3] ? JSON.parse(String(param)) : param;
                        if (!isDeepStrictEqual(row[column], expected)) return [];
                    }
                    for (const m of text.matchAll(/"(\w+)" is null/g)) {
                        const column = CAMEL[m[1] ?? ''] ?? m[1] ?? '';
                        if (row[column] !== null && row[column] !== undefined) return [];
                    }
                    const { updatedAt: _at, updatedById, ...changes } = values;
                    Object.assign(row, structuredClone(changes));
                    audit.push(updatedById);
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
    return { ctx, update, audit };
}

/** Runs 0248 then 0249 over staging, as the next deploy will. */
async function migrateStaging(state: State) {
    await up0248(buildCtx(state).ctx);
    return up(buildCtx(state).ctx);
}

function expectAtBaseline(state: State): void {
    for (const [slug, row] of state.posts) {
        const base = baselinePost(slug);
        expect(row.content, slug).toBe(base.content);
        expect(row.summary, slug).toBe(base.summary);
        expect(row.media, slug).toEqual(base.media);
        // Staging never stored the legacy SEO keywords; title and description must match.
        expect(row.seo?.description, slug).toBe(base.seo?.description);
        expect(row.seo?.title, slug).toBe(base.seo?.title);
    }
    const liebig = state.destinations.get(LIEBIG_ID);
    const base = baselineLiebig();
    expect(liebig?.summary).toBe(base.summary);
    expect(liebig?.summaryI18n).toEqual(base.summaryI18n);
    // The baseline metadata carries more fields than staging's; the summary entry must match.
    expect(liebig?.translationMeta?.summary).toEqual(base.translationMeta?.summary);
}

describe('HOS-3193 demo post facts: payload contents', () => {
    it('is a non-destructive required migration, so the production gate never blocks a batch', () => {
        // Assert
        expect(meta).toEqual({
            name: '0249-hos-3193-example-post-facts',
            group: 'required',
            destructive: false
        });
    });

    it('carries every factual fragment and the Liebig rename', () => {
        // Assert
        expect(postFactFixes).toHaveLength(29);
        for (const fix of EXPECTED_FACT_FRAGMENTS) {
            expect(postFactFixes).toContainEqual({ ...fix, field: 'content' });
        }
        expect(destinationSummaryFixes).toEqual([
            {
                seedKey: '007-destination-liebig',
                field: 'summary',
                from: 'Bien Industrial de la Nación',
                to: 'Bien de Interés Industrial Nacional'
            }
        ]);
    });
});

describe('HOS-3193 demo post facts: baseline parity', () => {
    it.each(
        postFactFixes.map((fix) => [`${fix.key} ${fix.field}: ${fix.to}`, fix] as const)
    )('carries the corrected fragment in the baseline (%s)', (_label, fix) => {
        // Arrange
        const text = fieldText(baselinePost(fix.key), fix.field);

        // Assert
        expect(text).toContain(fix.to);
        expect(text).not.toContain(fix.from);
        // A replacement that re-contains its own source would match again on a re-run.
        expect(fix.to).not.toContain(fix.from);
    });

    it('renames Liebig in the summary, every translation and its source hashes', () => {
        // Arrange
        const liebig = baselineLiebig();
        const hash = computeTranslationSourceHash({ text: liebig.summary }).hash;
        const summaryMeta = (liebig.translationMeta?.summary ?? {}) as Record<
            string,
            { sourceHash?: string }
        >;

        // Assert
        for (const text of [liebig.summary, ...Object.values(liebig.summaryI18n ?? {})]) {
            expect(text).toContain('Bien de Interés Industrial Nacional');
            expect(text).not.toContain('Bien Industrial de la Nación');
        }
        expect(Object.keys(liebig.summaryI18n ?? {}).sort()).toEqual(['en', 'es', 'pt']);
        expect(summaryMeta.en?.sourceHash).toBe(hash);
        expect(summaryMeta.pt?.sourceHash).toBe(hash);
    });
});

describe('HOS-3193 demo post facts: up() over the frozen staging rows', () => {
    it('starts from rows that still carry the removed claims', () => {
        // Arrange
        const text = JSON.stringify(
            stagingState().posts.get('destinos-imperdibles-entre-rios-2024')
        );

        // Assert
        expect(text).toContain('capital de la Confederación Argentina entre 1854 y 1861');
        expect(JSON.stringify(snapshot)).toContain('Bien Industrial de la Nación');
    });

    it('brings staging to exactly the baseline text', async () => {
        // Arrange
        const state = stagingState();

        // Act
        const result = await migrateStaging(state);

        // Assert
        expectAtBaseline(state);
        const migrated = JSON.stringify([...state.posts.values(), ...state.destinations.values()]);
        for (const claim of REMOVED_CLAIMS) expect(migrated).not.toContain(claim);
        expect(result.counts).toEqual({
            postFragmentsUpdated: postFactFixes.length,
            destinationSummariesUpdated: 1
        });
    });

    it('writes nothing on a second run', async () => {
        // Arrange
        const state = stagingState();
        await migrateStaging(state);
        const { ctx, update } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });

    it('stamps every write with the migration actor', async () => {
        // Arrange
        const state = stagingState();
        await up0248(buildCtx(state).ctx);
        const { ctx, audit } = buildCtx(state);

        // Act
        await up(ctx);

        // Assert
        expect(audit).toHaveLength(state.posts.size + 1);
        expect(audit.every((id) => id === 'migration-actor')).toBe(true);
    });

    it('does not overwrite a post an operator already rewrote', async () => {
        // Arrange
        const state = stagingState();
        const edited = 'Texto reescrito por el equipo editorial.';
        const post = state.posts.get('playas-y-balnearios-de-entre-rios');
        if (!post) throw new Error('Missing row');
        post.content = edited;

        // Act
        await migrateStaging(state);

        // Assert
        expect(post.content).toBe(edited);
    });

    it('fixes the old fragment inside a partially edited text and keeps the rest of the edit', async () => {
        // Arrange
        const state = stagingState();
        const slug = 'tradiciones-y-costumbres-de-entre-rios';
        const post = state.posts.get(slug);
        if (!post) throw new Error('Missing row');
        post.content = `Nota del editor. ${post.content} Texto agregado.`;

        // Act
        await migrateStaging(state);

        // Assert
        expect(post.content).toBe(`Nota del editor. ${baselinePost(slug).content} Texto agregado.`);
    });

    it('counts nothing when another process edits a row between the read and the write', async () => {
        // Arrange
        const state = stagingState();
        await up0248(buildCtx(state).ctx);
        const concurrent = 'Editado por otro proceso mientras corría la migración.';
        // Every post has a content fix; Liebig's write is guarded on its summary.
        const { ctx, update } = buildCtx(state, (table, row) => {
            if (table === 'posts') row.content = concurrent;
            else row.summary = concurrent;
        });

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).toHaveBeenCalledTimes(state.posts.size + 1);
        for (const row of state.posts.values()) expect(row.content).toBe(concurrent);
        const liebig = state.destinations.get(LIEBIG_ID);
        expect(liebig?.summary).toBe(concurrent);
        expect(liebig?.summaryI18n).toEqual(snapshot.destinations[0]?.summaryI18n);
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });

    it.each([
        {
            label: "Liebig's summary_i18n",
            table: 'destinations',
            key: LIEBIG_ID,
            edit: (row: Json) => {
                row.summaryI18n = { ...(row.summaryI18n as Json), en: 'Edited by someone else.' };
            }
        },
        {
            label: "Liebig's translation_meta",
            table: 'destinations',
            key: LIEBIG_ID,
            edit: (row: Json) => {
                row.translationMeta = { ...(row.translationMeta as Json), concurrent: {} };
            }
        },
        {
            label: "a post's summary",
            table: 'posts',
            key: 'tradiciones-y-costumbres-de-entre-rios',
            edit: (row: Json) => {
                row.summary = 'Resumen editado por otro proceso.';
            }
        },
        {
            label: "a post's seo",
            table: 'posts',
            key: 'eventos-culturales-concordia-agenda-2024',
            edit: (row: Json) => {
                row.seo = { ...(row.seo as Json), title: 'Título editado por otro proceso' };
            }
        },
        {
            label: "a post's media",
            table: 'posts',
            key: 'eventos-culturales-concordia-agenda-2024',
            edit: (row: Json) => {
                row.media = { ...(row.media as Json), editedBy: 'otro proceso' };
            }
        }
    ] as const)('counts and writes nothing when $label changes between the read and the write', async ({
        table,
        key,
        edit
    }) => {
        // Arrange: staging after 0248, reduced to the one row under test.
        const full = stagingState();
        await up0248(buildCtx(full).ctx);
        const source = (table === 'posts' ? full.posts : full.destinations) as Map<string, Json>;
        const row = source.get(key);
        if (!row) throw new Error(`Missing row ${key}`);
        const state: State = { posts: new Map(), destinations: new Map() };
        (table === 'posts' ? state.posts : state.destinations).set(key, row as never);
        const expected = structuredClone(row);
        edit(expected);
        const { ctx, audit } = buildCtx(state, (_table, read) => edit(read));

        // Act
        const result = await up(ctx);

        // Assert: the row holds only the concurrent edit; the migration wrote nothing.
        expect(row).toEqual(expected);
        expect(audit).toEqual([]);
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });

    it('keeps the source hash of a translation that was already stale', async () => {
        // Arrange
        const state = stagingState();
        const liebig = state.destinations.get(LIEBIG_ID);
        const summaryMeta = liebig?.translationMeta?.summary as
            | Record<string, { sourceHash: string }>
            | undefined;
        if (!summaryMeta?.en) throw new Error('Missing translation meta');
        const stale = 'a'.repeat(64);
        summaryMeta.en.sourceHash = stale;

        // Act
        await migrateStaging(state);

        // Assert
        const after = liebig?.translationMeta?.summary as Record<string, { sourceHash: string }>;
        expect(after.en?.sourceHash).toBe(stale);
        expect(after.pt?.sourceHash).toBe(
            computeTranslationSourceHash({ text: baselineLiebig().summary }).hash
        );
    });

    it('still renames an untranslated summary', async () => {
        // Arrange
        const state = stagingState();
        const liebig = state.destinations.get(LIEBIG_ID);
        if (!liebig) throw new Error('Missing row');
        liebig.summaryI18n = null;
        liebig.translationMeta = null;

        // Act
        await migrateStaging(state);

        // Assert
        expect(liebig.summary).toBe(baselineLiebig().summary);
    });

    it('writes nothing where the demo posts and Liebig do not exist', async () => {
        // Arrange
        const { ctx, update } = buildCtx({ posts: new Map(), destinations: new Map() });

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });

    it('writes nothing on a fresh database seeded from the corrected baseline', async () => {
        // Arrange
        const state: State = { posts: new Map(), destinations: new Map() };
        for (const slug of new Set(postFactFixes.map((fix) => fix.key))) {
            state.posts.set(slug, structuredClone(baselinePost(slug)));
        }
        state.destinations.set(LIEBIG_ID, baselineLiebig());
        const { ctx, update } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });
});
