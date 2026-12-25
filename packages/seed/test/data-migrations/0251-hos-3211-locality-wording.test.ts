// turbo-inputs: package-internal (src/data/destination and data-migrations/data live in packages/seed)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { computeTranslationSourceHash } from '@repo/service-core';
import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
    localityDestinationFixes,
    localityPostFixes,
    meta,
    up
} from '../../src/data-migrations/0251-hos-3211-locality-wording';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';
import { revertLocalityDestination } from './__helpers__/0251-locality-revert';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const POSTS_DIR = path.join(SRC, 'data-migrations/data/real-blog-posts');
const CDU_SEED_KEY = '011-destination-concepcion-del-uruguay';
const CDU_FILE = path.join(SRC, `data/destination/${CDU_SEED_KEY}.json`);
const CDU_ID = deterministicFixtureId({ seedKey: `destination:${CDU_SEED_KEY}` });
const dialect = new PgDialect();

type Json = Record<string, unknown>;
type PostRow = { title: string; summary: string; content: string; seo: Json };
type DestinationRow = {
    summary: string;
    summaryI18n: Json | null;
    description: string;
    descriptionI18n: Json | null;
    seo: Json | null;
    seoI18n: Json | null;
    translationMeta: Json | null;
};
interface State {
    posts: Map<string, PostRow>;
    destinations: Map<string, DestinationRow>;
}

/**
 * Phrases the migration must carry, written out by hand and deliberately NOT derived from the
 * payload, so deleting one there fails here.
 */
const EXPECTED_POST_FRAGMENTS = [
    {
        key: 'tierra-de-palmares-colon-san-jose-liebig-ubajay-villa-elisa',
        field: 'content',
        from: 'saltando entre pueblos que, juntos,',
        to: 'saltando entre localidades que, juntas,'
    },
    {
        key: 'mejores-destinos-entre-rios-viajar-con-chicos',
        field: 'seo',
        from: 'El Palmar y pueblos seguros:',
        to: 'El Palmar y localidades seguras:'
    },
    {
        key: 'turismo-rural-entre-rios',
        field: 'title',
        from: 'estancias, campo y vida de pueblo',
        to: 'estancias, campo y vida en localidades chicas'
    },
    {
        key: 'escapadas-fin-de-semana-rio-uruguay',
        field: 'content',
        from: 'una vida de pueblo isleño que sorprende',
        to: 'una vida isleña que sorprende'
    },
    {
        key: 'turismo-rural-entre-rios',
        field: 'content',
        from: 'alojamientos rurales y de pueblo]',
        to: 'alojamientos rurales y en localidades chicas]'
    },
    {
        key: 'escapadas-fin-de-semana-rio-uruguay',
        field: 'summary',
        from: 'ciudades conocidas con pueblos pequeños.',
        to: 'ciudades conocidas con localidades pequeñas.'
    }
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

function baselineCdu(): DestinationRow & { summaryI18n: Record<string, string> } {
    return JSON.parse(readFileSync(CDU_FILE, 'utf-8'));
}

/** Text of a post field, jsonb serialized. */
function fieldText(row: PostRow, field: 'title' | 'summary' | 'content' | 'seo'): string {
    const value = row[field];
    return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Reverses every fragment of a post over its baseline, giving the text staging serves today. */
function livePost(slug: string): PostRow {
    const live = structuredClone(baselinePost(slug));
    for (const fix of localityPostFixes.filter((candidate) => candidate.key === slug)) {
        if (fix.field === 'seo') {
            live.seo = JSON.parse(JSON.stringify(live.seo).split(fix.to).join(fix.from));
        } else {
            live[fix.field] = live[fix.field].split(fix.to).join(fix.from);
        }
    }
    return live;
}

/** The Concepción del Uruguay row as it was before this migration. */
function liveCdu(): DestinationRow {
    return revertLocalityDestination({
        seedKey: CDU_SEED_KEY,
        fixture: structuredClone(baselineCdu()) as unknown as Json
    }) as unknown as DestinationRow;
}

function liveState(): State {
    const state: State = { posts: new Map(), destinations: new Map() };
    for (const slug of new Set(localityPostFixes.map((fix) => fix.key))) {
        state.posts.set(slug, livePost(slug));
    }
    state.destinations.set(CDU_ID, liveCdu());
    return state;
}

const CAMEL: Readonly<Record<string, string>> = {
    summary_i18n: 'summaryI18n',
    description_i18n: 'descriptionI18n',
    seo_i18n: 'seoI18n',
    translation_meta: 'translationMeta'
};

/**
 * In-memory stand-in for the drizzle calls the migration makes. Each write evaluates the guards
 * it receives (`col = $n`, `col = $n::jsonb`, `col is null`) against the stored row.
 * `afterRead` simulates another process editing a row between the read and the write.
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
                        if (row[column] === null || row[column] === undefined) return [];
                        const expected = m[3] ? JSON.parse(String(param)) : param;
                        if (!isDeepStrictEqual(row[column], expected)) return [];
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

describe('HOS-3211 locality wording: payload contents', () => {
    it('is a non-destructive required migration, so the production gate never blocks a batch', () => {
        // Assert
        expect(meta).toEqual({
            name: '0251-hos-3211-locality-wording',
            group: 'required',
            destructive: false
        });
    });

    it('carries the hand-written fragments and the Concepción del Uruguay es/en/pt summary', () => {
        // Assert
        for (const fix of EXPECTED_POST_FRAGMENTS) expect(localityPostFixes).toContainEqual(fix);
        expect(localityDestinationFixes).toEqual([
            {
                seedKey: CDU_SEED_KEY,
                field: 'summary',
                from: 'Primera capital histórica de Entre Ríos, ciudad universitaria',
                to: 'Capital de Entre Ríos entre 1860 y 1883, ciudad universitaria'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'summary',
                from: 'Foi a primeira capital histórica de Entre Ríos, cidade universitária',
                to: 'Capital de Entre Ríos entre 1860 e 1883, cidade universitária'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'summary',
                from: 'It was the first historical capital of Entre Ríos, a university city',
                to: 'Capital of Entre Ríos between 1860 and 1883, a university city'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'description',
                from: 'y fue la primera capital histórica de Entre Ríos.',
                to: 'y fue capital de Entre Ríos entre 1860 y 1883.'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'description',
                from: 'e foi a primeira capital histórica de Entre Ríos.',
                to: 'e foi capital de Entre Ríos entre 1860 e 1883.'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'description',
                from: 'and was the first historical capital of Entre Ríos.',
                to: 'and was the capital of Entre Ríos between 1860 and 1883.'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'seoTitle',
                from: 'Primera Capital de Entre Ríos',
                to: 'Capital Histórica de Entre Ríos'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'seoTitle',
                from: 'First Capital of Entre Ríos',
                to: 'Historic Capital of Entre Ríos'
            },
            {
                seedKey: CDU_SEED_KEY,
                field: 'seoTitle',
                from: 'Primeira Capital de Entre Ríos',
                to: 'Capital Histórica de Entre Ríos'
            }
        ]);
    });

    it('touches the eleven curated posts only', () => {
        // Act
        const slugs = new Set(localityPostFixes.map((fix) => fix.key));

        // Assert
        expect(slugs.size).toBe(11);
    });
});

describe('HOS-3211 locality wording: baseline parity', () => {
    it.each(
        localityPostFixes.map((fix) => [`${fix.key} ${fix.field}: ${fix.to}`, fix] as const)
    )('carries the corrected fragment in the baseline (%s)', (_label, fix) => {
        // Arrange
        const text = fieldText(baselinePost(fix.key), fix.field);

        // Assert
        expect(text).toContain(fix.to);
        expect(text).not.toContain(fix.from);
        // A replacement that re-contains its own source would match again on a re-run.
        expect(fix.to).not.toContain(fix.from);
    });

    it('carries the corrected summary, description and SEO title in es, pt and en, with their source hashes', () => {
        // Arrange
        const cdu = baselineCdu();
        const meta = (cdu.translationMeta ?? {}) as Record<
            string,
            Record<string, { sourceHash?: string }>
        >;
        const seoI18n = cdu.seoI18n as Record<string, { title: string }>;
        const descriptionI18n = cdu.descriptionI18n as Record<string, string>;
        const claim = /primera|primeira|first/i;

        // Assert
        expect(Object.keys(cdu.summaryI18n).sort()).toEqual(['en', 'es', 'pt']);
        expect(cdu.summaryI18n.es).toBe(cdu.summary);
        expect(descriptionI18n.es).toBe(cdu.description);
        for (const text of [cdu.summary, ...Object.values(cdu.summaryI18n)]) {
            expect(text).not.toMatch(claim);
            expect(text).toMatch(/1860/);
        }
        for (const text of [cdu.description, ...Object.values(descriptionI18n)]) {
            expect(text).not.toMatch(/(?:primera|primeira|first) (?:capital|historical)/i);
            expect(text).toMatch(/1860 (?:y|e|and) 1883/);
        }
        const titles = [(cdu.seo as { title: string }).title, seoI18n.en?.title, seoI18n.pt?.title];
        for (const title of titles) expect(title).not.toMatch(claim);
        expect(titles).toEqual([
            'Concepción del Uruguay | Capital Histórica de Entre Ríos',
            'Concepción del Uruguay | Historic Capital of Entre Ríos',
            'Concepción del Uruguay | Capital Histórica de Entre Ríos'
        ]);
        const sources = {
            summary: cdu.summary,
            description: cdu.description,
            seoTitle: titles[0] as string
        };
        for (const [key, text] of Object.entries(sources)) {
            const hash = computeTranslationSourceHash({ text }).hash;
            expect(meta[key]?.en?.sourceHash, key).toBe(hash);
            expect(meta[key]?.pt?.sourceHash, key).toBe(hash);
        }
    });
});

describe('HOS-3211 locality wording: up() over the pre-migration rows', () => {
    it('starts from rows that still use «pueblo» and «primera capital»', () => {
        // Arrange
        const state = liveState();

        // Assert
        expect(JSON.stringify([...state.posts.values()])).toMatch(
            /pueblos? (tranquilos?|seguros)/i
        );
        expect(state.destinations.get(CDU_ID)?.summary).toContain('Primera capital histórica');
        expect(state.destinations.get(CDU_ID)?.description).toContain('primera capital histórica');
        expect(state.destinations.get(CDU_ID)?.seo?.title).toContain('Primera Capital');
    });

    it('brings the rows to exactly the baseline text', async () => {
        // Arrange
        const state = liveState();
        const { ctx } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        for (const [slug, row] of state.posts) {
            const base = baselinePost(slug);
            expect(row.title, slug).toBe(base.title);
            expect(row.summary, slug).toBe(base.summary);
            expect(row.content, slug).toBe(base.content);
            expect(row.seo, slug).toEqual(base.seo);
        }
        const cdu = state.destinations.get(CDU_ID);
        const base = baselineCdu();
        expect(cdu?.summary).toBe(base.summary);
        expect(cdu?.summaryI18n).toEqual(base.summaryI18n);
        expect(cdu?.description).toBe(base.description);
        expect(cdu?.descriptionI18n).toEqual(base.descriptionI18n);
        expect(cdu?.seo).toEqual(base.seo);
        expect(cdu?.seoI18n).toEqual(base.seoI18n);
        expect(cdu?.translationMeta).toEqual(base.translationMeta);
        expect(result.counts).toEqual({
            postFragmentsUpdated: localityPostFixes.length,
            destinationSummariesUpdated: 1
        });
    });

    it('writes nothing on a second run', async () => {
        // Arrange
        const state = liveState();
        await up(buildCtx(state).ctx);
        const { ctx, update } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });

    it('stamps every write with the migration actor', async () => {
        // Arrange
        const state = liveState();
        const { ctx, audit } = buildCtx(state);

        // Act
        await up(ctx);

        // Assert
        expect(audit).toHaveLength(state.posts.size + 1);
        expect(audit.every((id) => id === 'migration-actor')).toBe(true);
    });

    it('does not overwrite a post an operator already rewrote', async () => {
        // Arrange
        const state = liveState();
        const edited = 'Texto reescrito por el equipo editorial.';
        const post = state.posts.get('viajar-con-mascota-costa-del-uruguay');
        if (!post) throw new Error('Missing row');
        post.content = edited;

        // Act
        await up(buildCtx(state).ctx);

        // Assert
        expect(post.content).toBe(edited);
    });

    it('fixes the old fragment inside a partially edited text and keeps the rest of the edit', async () => {
        // Arrange
        const state = liveState();
        const slug = 'sabores-de-la-costa-del-uruguay';
        const post = state.posts.get(slug);
        if (!post) throw new Error('Missing row');
        post.content = `Nota del editor. ${post.content} Texto agregado.`;

        // Act
        await up(buildCtx(state).ctx);

        // Assert
        expect(post.content).toBe(`Nota del editor. ${baselinePost(slug).content} Texto agregado.`);
    });

    it('keeps the source hash of a translation that was already stale', async () => {
        // Arrange
        const state = liveState();
        const cdu = state.destinations.get(CDU_ID);
        const summaryMeta = cdu?.translationMeta?.summary as
            | Record<string, { sourceHash: string }>
            | undefined;
        if (!summaryMeta?.en) throw new Error('Missing translation meta');
        const stale = 'a'.repeat(64);
        summaryMeta.en.sourceHash = stale;

        // Act
        await up(buildCtx(state).ctx);

        // Assert
        const after = cdu?.translationMeta?.summary as Record<string, { sourceHash: string }>;
        expect(after.en?.sourceHash).toBe(stale);
        expect(after.pt?.sourceHash).toBe(
            computeTranslationSourceHash({ text: baselineCdu().summary }).hash
        );
    });

    it.each([
        {
            field: 'summary',
            edit: (row: DestinationRow) => {
                row.summaryI18n = { ...(row.summaryI18n as Json), en: 'Resumen editado a mano.' };
            }
        },
        {
            field: 'description',
            edit: (row: DestinationRow) => {
                row.descriptionI18n = {
                    ...(row.descriptionI18n as Json),
                    en: 'Description edited by hand.'
                };
            }
        },
        {
            field: 'seoTitle',
            edit: (row: DestinationRow) => {
                row.seoI18n = {
                    ...(row.seoI18n as Json),
                    en: { ...((row.seoI18n as Json).en as Json), title: 'Title edited by hand' }
                };
            }
        }
    ] as const)('does not mark an en $field fresh when that text was hand-edited without the old fragment', async ({
        field,
        edit
    }) => {
        // Arrange: en text rewritten by hand, its hash still in sync with the old Spanish text.
        const state = liveState();
        const cdu = state.destinations.get(CDU_ID);
        if (!cdu) throw new Error('Missing row');
        edit(cdu);
        const metaOf = (row: DestinationRow) =>
            (row.translationMeta as Record<string, Record<string, { sourceHash: string }>>)[field];
        const staleHash = metaOf(cdu)?.en?.sourceHash;

        // Act
        await up(buildCtx(state).ctx);

        // Assert: en keeps its stale hash (it still needs a review); pt, patched, moves.
        const after = metaOf(cdu);
        const base = (baselineCdu().translationMeta as Record<string, Record<string, Json>>)[field];
        expect(after?.en?.sourceHash).toBe(staleHash);
        expect(after?.en?.sourceHash).not.toBe(base?.en?.sourceHash);
        expect(after?.pt?.sourceHash).toBe(base?.pt?.sourceHash);
    });

    it('counts and writes nothing when another process edits a row between the read and the write', async () => {
        // Arrange
        const state = liveState();
        const concurrent = 'Editado por otro proceso mientras corría la migración.';
        const { ctx, audit } = buildCtx(state, (table, row) => {
            if (table === 'posts') row.content = concurrent;
            else row.summary = concurrent;
        });

        // Act
        const result = await up(ctx);

        // Assert
        for (const row of state.posts.values()) expect(row.content).toBe(concurrent);
        expect(state.destinations.get(CDU_ID)?.summary).toBe(concurrent);
        expect(audit).toEqual([]);
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });

    it('writes nothing where the curated posts and the destination do not exist', async () => {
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
        for (const slug of new Set(localityPostFixes.map((fix) => fix.key))) {
            state.posts.set(slug, structuredClone(baselinePost(slug)));
        }
        state.destinations.set(CDU_ID, baselineCdu());
        const { ctx, update } = buildCtx(state);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ postFragmentsUpdated: 0, destinationSummariesUpdated: 0 });
    });
});
