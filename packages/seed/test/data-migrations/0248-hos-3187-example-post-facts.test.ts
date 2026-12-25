// turbo-inputs: package-internal (src/data/post lives in packages/seed)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
    type ExamplePostFactFix,
    examplePostFactFixes,
    meta,
    up
} from '../../src/data-migrations/0248-hos-3187-example-post-facts';
import { postFactFixes } from '../../src/data-migrations/0249-hos-3193-example-post-facts';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const POSTS_DIR = path.join(SRC, 'data/post');
const dialect = new PgDialect();

/**
 * The exact fragments 0248 must carry, written out by hand and deliberately NOT derived from the
 * payload: the parity tests below are generated from the payload, so deleting a fragment there
 * would silently delete its test too.
 */
const EXPECTED_FRAGMENTS: readonly ExamplePostFactFix[] = [
    {
        table: 'posts',
        key: 'destinos-imperdibles-entre-rios-2024',
        field: 'content',
        from: 'Su Fiesta Nacional de la Citricultura, en mayo, es uno de los eventos más importantes del calendario provincial.',
        to: 'Su Fiesta Provincial de la Citricultura es uno de los eventos más importantes de su calendario.'
    },
    {
        table: 'posts',
        key: 'eventos-culturales-concordia-agenda-2024',
        field: 'content',
        from: 'se realiza en noviembre durante 10 días e incluye',
        to: 'se realiza a fin de año e incluye'
    },
    {
        table: 'posts',
        key: 'eventos-culturales-concordia-agenda-2024',
        field: 'content',
        from: 'adicional durante festivales. Para llegar a Concordia desde Buenos Aires hay vuelos diarios al aeropuerto local.',
        to: 'adicional durante festivales.'
    },
    {
        table: 'posts',
        key: 'eventos-culturales-concordia-agenda-2024',
        field: 'content',
        from: 'Festival Nacional de la Citricultura (noviembre)',
        to: 'Festival Nacional de la Citricultura (a fin de año)'
    },
    {
        table: 'posts',
        key: 'museos-y-patrimonio-cultural-de-entre-rios',
        field: 'content',
        from: "instalado en 1903, llegó a ser conocido como 'la cocina más grande del mundo' por su producción de extracto de carne y corned beef exportado a Europa durante las dos guerras mundiales.",
        to: 'instalado a comienzos del siglo XX, producía extracto de carne y corned beef exportados a Europa, también durante las dos guerras mundiales.'
    },
    {
        table: 'posts',
        key: 'museos-y-patrimonio-cultural-de-entre-rios',
        field: 'content',
        from: 'Bien Industrial de la Nación en 2017',
        to: 'Bien de Interés Industrial Nacional en 2017'
    },
    {
        table: 'posts',
        key: 'festivales-de-musica-y-arte-en-entre-rios',
        field: 'content',
        from: '**Fiesta Nacional de la Citricultura (Chajarí y Concordia)**',
        to: '**Fiesta Nacional de la Citricultura (Concordia)**'
    },
    {
        table: 'posts',
        key: 'festivales-de-musica-y-arte-en-entre-rios',
        field: 'content',
        from: 'reúnen a miles de personas durante una semana de mayo.',
        to: 'reúnen a miles de personas. Chajarí celebra su propia Fiesta Provincial de la Citricultura.'
    },
    {
        table: 'posts',
        key: 'guia-completa-para-visitar-entre-rios',
        field: 'content',
        from: 'Paraná (con vuelos diarios desde Aeroparque). Concordia también tiene aeropuerto con servicios reducidos. Desde',
        to: 'Paraná (con vuelos diarios desde Aeroparque). Desde'
    }
];

/** Baseline fixture of each demo post this migration patches. */
const POST_FILES: Readonly<Record<string, string>> = {
    'destinos-imperdibles-entre-rios-2024': '001-tourism-destinos-imperdibles-entre-rios.json',
    'eventos-culturales-concordia-agenda-2024':
        '008-events-eventos-culturales-concordia-agenda.json',
    'museos-y-patrimonio-cultural-de-entre-rios':
        '009-culture-museos-y-patrimonio-cultural-de-entre-rios.json',
    'festivales-de-musica-y-arte-en-entre-rios':
        '010-festivals-festivales-de-musica-y-arte-en-entre-rios.json',
    'guia-completa-para-visitar-entre-rios':
        '018-general-guia-completa-para-visitar-entre-rios.json'
};

/** The claims HOS-3187 removes; none may survive in the baseline or in a migrated row. */
const FORBIDDEN_CLAIMS = [
    'cocina más grande del mundo',
    'Fiesta Nacional de la Citricultura, en mayo',
    'Fiesta Nacional de la Citricultura (Chajarí',
    'durante una semana de mayo',
    'vuelos diarios al aeropuerto local',
    'Concordia también tiene aeropuerto',
    'Bien Industrial de la Nación'
] as const;

/**
 * The baseline post as 0248 left it: the current fixture with the later content fixes of 0249
 * (HOS-3193) undone, so this migration is still checked against its own end state.
 */
function readPost(slug: string): { slug: string; content: string } {
    const file = POST_FILES[slug];
    if (!file) throw new Error(`No post file for ${slug}`);
    const post = JSON.parse(readFileSync(path.join(POSTS_DIR, file), 'utf-8')) as {
        slug: string;
        content: string;
    };
    const content = postFactFixes
        .filter((fix) => fix.key === slug && fix.field === 'content')
        .reduceRight((v, fix) => v.split(fix.to).join(fix.from), post.content);
    return { ...post, content };
}

/** Rebuilds the text staging was seeded with, by undoing this migration's fragments. */
function seededContent(slug: string): string {
    return examplePostFactFixes
        .filter((fix) => fix.key === slug)
        .reduce((v, fix) => v.split(fix.to).join(fix.from), readPost(slug).content);
}

describe('HOS-3187 demo post facts: payload contents', () => {
    it('carries exactly the expected fragments', () => {
        // Assert
        expect(examplePostFactFixes).toEqual(EXPECTED_FRAGMENTS);
    });

    it('is a non-destructive required migration, so the production gate never blocks a batch', () => {
        // Assert
        expect(meta).toEqual({
            name: '0248-hos-3187-example-post-facts',
            group: 'required',
            destructive: false
        });
    });
});

describe('HOS-3187 demo post facts: baseline parity', () => {
    it.each(Object.keys(POST_FILES))('the fixture slug matches the payload key (%s)', (slug) => {
        // Assert
        expect(readPost(slug).slug).toBe(slug);
    });

    it.each(
        examplePostFactFixes.map((fix) => [`${fix.key}: ${fix.to}`, fix] as const)
    )('carries the corrected fragment in the baseline (%s)', (_label, fix) => {
        // Arrange
        const { content } = readPost(fix.key);

        // Assert
        expect(content).toContain(fix.to);
        expect(content).not.toContain(fix.from);
        // A replacement that re-contains its own source would match again on a re-run.
        expect(fix.to).not.toContain(fix.from);
    });

    it('keeps every demo post free of the removed claims', () => {
        // Arrange
        const files = readdirPosts();

        // Assert
        expect(files.length).toBeGreaterThanOrEqual(Object.keys(POST_FILES).length);
        for (const [name, text] of files) {
            for (const claim of FORBIDDEN_CLAIMS) {
                expect(text, `${name} still has: ${claim}`).not.toContain(claim);
            }
        }
    });

    it('rebuilds the seeded text with the claims staging still serves', () => {
        // Act
        const seeded = Object.keys(POST_FILES).map(seededContent).join('\n');

        // Assert
        expect(seeded).toContain("'la cocina más grande del mundo'");
        expect(seeded).toContain('Fiesta Nacional de la Citricultura (Chajarí y Concordia)');
        expect(seeded).toContain('Su Fiesta Nacional de la Citricultura, en mayo');
    });
});

function readdirPosts(): (readonly [string, string])[] {
    return readdirSync(POSTS_DIR)
        .filter((file) => file.endsWith('.json'))
        .map((file) => [file, readFileSync(path.join(POSTS_DIR, file), 'utf-8')] as const);
}

/**
 * In-memory stand-in for the drizzle calls 0248 makes, evaluating the params it sends.
 * `afterRead` runs right after a row is read, to simulate another process editing it
 * between the read and the conditional write.
 */
function buildCtx(
    rows: Map<string, { content: string }>,
    afterRead?: (slug: string, row: { content: string }) => void
) {
    const audit: string[] = [];
    const select = () => ({
        from: () => ({
            where: (condition: SQL) => ({
                limit: async () => {
                    const [slug] = dialect.sqlToQuery(condition).params as string[];
                    const row = rows.get(String(slug));
                    if (!row) return [];
                    const read = structuredClone(row);
                    afterRead?.(String(slug), row);
                    return [read];
                }
            })
        })
    });
    const update = vi.fn(() => ({
        set: (values: { content: string; updatedById: string }) => ({
            where: (condition: SQL) => ({
                returning: async () => {
                    const [slug, guard] = dialect.sqlToQuery(condition).params as string[];
                    const row = rows.get(String(slug));
                    if (!row || row.content !== guard) return [];
                    row.content = values.content;
                    audit.push(values.updatedById);
                    return [{ id: slug }];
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

function seedRows(): Map<string, { content: string }> {
    return new Map(Object.keys(POST_FILES).map((slug) => [slug, { content: seededContent(slug) }]));
}

describe('HOS-3187 demo post facts: up()', () => {
    it('brings seeded rows to exactly the baseline text', async () => {
        // Arrange
        const rows = seedRows();
        const { ctx, audit } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        for (const [slug, row] of rows) {
            expect(row.content).toBe(readPost(slug).content);
            for (const claim of FORBIDDEN_CLAIMS) expect(row.content).not.toContain(claim);
        }
        expect(result.counts).toEqual({ fragmentsUpdated: examplePostFactFixes.length });
        expect(audit).toHaveLength(Object.keys(POST_FILES).length);
        expect(audit.every((id) => id === 'migration-actor')).toBe(true);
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

    it('does not overwrite a post an operator already rewrote', async () => {
        // Arrange
        const rows = seedRows();
        const edited = 'Texto reescrito por el equipo editorial.';
        const post = rows.get('museos-y-patrimonio-cultural-de-entre-rios');
        if (!post) throw new Error('Missing row');
        post.content = edited;

        // Act
        await up(buildCtx(rows).ctx);

        // Assert
        expect(post.content).toBe(edited);
    });

    it('fixes the old fragment inside a partially edited text and keeps the rest of the edit', async () => {
        // Arrange
        const rows = seedRows();
        const slug = 'festivales-de-musica-y-arte-en-entre-rios';
        const post = rows.get(slug);
        if (!post) throw new Error('Missing row');
        post.content = `Nota del editor. ${post.content} Texto agregado.`;

        // Act
        await up(buildCtx(rows).ctx);

        // Assert
        expect(post.content).toBe(`Nota del editor. ${readPost(slug).content} Texto agregado.`);
    });

    it('counts nothing when another process edits the post between the read and the write', async () => {
        // Arrange
        const rows = seedRows();
        const concurrent = 'Editado por otro proceso mientras corría la migración.';
        const { ctx, update } = buildCtx(rows, (_slug, row) => {
            row.content = concurrent;
        });

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).toHaveBeenCalledTimes(Object.keys(POST_FILES).length);
        for (const row of rows.values()) expect(row.content).toBe(concurrent);
        expect(result.counts).toEqual({ fragmentsUpdated: 0 });
    });

    it('writes nothing where the demo posts do not exist (production)', async () => {
        // Arrange
        const { ctx, update } = buildCtx(new Map());

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ fragmentsUpdated: 0 });
    });

    it('writes nothing on a fresh database seeded from the corrected baseline', async () => {
        // Arrange
        const rows = new Map(
            Object.keys(POST_FILES).map((slug) => [slug, { content: readPost(slug).content }])
        );
        const { ctx, update } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update).not.toHaveBeenCalled();
        expect(result.counts).toEqual({ fragmentsUpdated: 0 });
    });
});
