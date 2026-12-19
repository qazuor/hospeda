import { destinations } from '@repo/db/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import argentina from '../../src/data/destination/100-destination-argentina.json';
import litoral from '../../src/data/destination/101-destination-litoral.json';
import entreRios from '../../src/data/destination/102-destination-entre-rios.json';
import departamentoUruguay from '../../src/data/destination/103-destination-departamento-uruguay.json';
import { meta, up } from '../../src/data-migrations/0236-hos-3153-destination-summaries';
import fieldChanges from '../../src/data-migrations/data/0236-hos-3153-destination-fields.json';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';

const fixtures = [argentina, litoral, entreRios, departamentoUruguay];
const dialect = new PgDialect();

interface Row {
    summary: string;
    description: string;
    seo: { title: string; description: string; keywords: string[] } | null;
}

function readField(row: Row, field: string) {
    if (field === 'summary' || field === 'description') return row[field];
    if (field === 'seo.description') return row.seo?.description;
    throw new Error(`Unexpected field: ${field}`);
}

function writeField(row: Row, field: string, value: string) {
    if (field === 'summary' || field === 'description') row[field] = value;
    else if (field === 'seo.description' && row.seo) row.seo.description = value;
    else throw new Error(`Cannot write ${field}`);
}

/**
 * The baseline as 0236 leaves it. HOS-3154's data-migration 0237 later rewrites
 * the Departamento Uruguay fixture, so for that one row the baseline no longer
 * equals 0236's output; every other row must still match the baseline exactly.
 */
const supersededByLaterMigration = new Set([departamentoUruguay.id]);

function expectedAfter0236(fixture: (typeof fixtures)[number]) {
    const row = structuredClone(fixture);
    for (const { seedKey, field, to } of fieldChanges) {
        if (seedKey === fixture.id) writeField(row, field, to);
    }
    return row;
}

function seedRows() {
    const rows = new Map(fixtures.map((fixture) => [fixture.id, structuredClone(fixture)]));
    for (const { seedKey, field, from } of fieldChanges) {
        const row = rows.get(seedKey);
        if (!row) throw new Error(`Missing baseline fixture: ${seedKey}`);
        writeField(row, field, from);
    }
    return rows;
}

/** Like 0235, exercise the compiled SQL predicates against an in-memory row set. */
function buildCtx(rows: Map<string, Row>): SeedMigrationCtx {
    const actor = { id: '11111111-1111-4111-8111-111111111111' };
    const rowsById = new Map(
        [...rows].map(([seedKey, row]) => [
            deterministicFixtureId({ seedKey: `destination:${seedKey}` }),
            row
        ])
    );
    return {
        actor,
        db: {
            update: (table: unknown) => ({
                set: (values: Record<string, unknown>) => ({
                    where: (condition: SQL) => ({
                        returning: async () => {
                            expect(table).toBe(destinations);
                            const { sql, params } = dialect.sqlToQuery(condition);
                            const match = sql.match(
                                /^\("destinations"\."id" = \$1 and "destinations"\."(summary|description|seo)"( ->> 'description')? = \$2\)$/
                            );
                            if (!match) throw new Error(`Unexpected WHERE: ${sql}`);
                            const [, column, seoKey] = match;
                            const field = seoKey ? 'seo.description' : String(column);
                            const [id, oldValue] = params;
                            const row = rowsById.get(String(id));
                            if (!row || readField(row, field) !== oldValue) return [];

                            expect(Object.keys(values).sort()).toEqual([
                                column,
                                'updatedAt',
                                'updatedById'
                            ]);
                            expect(values.updatedAt instanceof Date).toBe(true);
                            expect(values.updatedById).toBe(actor.id);
                            let nextValue = values[String(column)];
                            if (seoKey) {
                                const set = dialect.sqlToQuery(nextValue as SQL);
                                expect(set.sql).toBe(
                                    `jsonb_set("destinations"."seo", '{description}', to_jsonb($1::text))`
                                );
                                [nextValue] = set.params;
                            }
                            if (typeof nextValue !== 'string')
                                throw new Error(`Invalid SET: ${field}`);
                            writeField(row, field, nextValue);
                            return [{ id }];
                        }
                    })
                })
            })
        }
    } as unknown as SeedMigrationCtx;
}

describe('0236 HOS-3153 destination summaries', () => {
    it('matches the four baseline fixtures exactly and leaves another destination alone', async () => {
        const rows = seedRows();
        const unrelatedKey = '999-unrelated-destination';
        // Give the unrelated row the exact same old text; only the id disqualifies it.
        const originalCountry = rows.get(argentina.id);
        if (!originalCountry) throw new Error('Missing Argentina row');
        const unrelated = structuredClone(originalCountry);
        rows.set(unrelatedKey, structuredClone(unrelated));

        const result = await up(buildCtx(rows));

        expect(meta).toEqual({
            name: '0236-hos-3153-destination-summaries',
            group: 'required',
            destructive: false
        });
        expect(result.counts).toEqual({ fieldsUpdated: 6 });
        expect(fixtures.map(({ id }) => rows.get(id))).toEqual(fixtures.map(expectedAfter0236));
        const current = fixtures.filter(({ id }) => !supersededByLaterMigration.has(id));
        expect(current.map(expectedAfter0236)).toEqual(current);
        expect(rows.get(unrelatedKey)).toEqual(unrelated);
    });

    it('corrects the base Spanish summary without touching summaryI18n', async () => {
        const summaryI18n = { en: 'An edited English summary', pt: 'Um resumo editado' };
        const litoralRow = seedRows().get(litoral.id);
        if (!litoralRow) throw new Error('Missing Litoral row');
        const row = { ...litoralRow, summaryI18n: structuredClone(summaryI18n) };
        const rows = new Map([[litoral.id, row]]);

        const result = await up(buildCtx(rows));

        expect(result.counts).toEqual({ fieldsUpdated: 1 });
        expect(row.summary).toBe(litoral.summary);
        expect(row.summaryI18n).toEqual(summaryI18n);
    });

    it('preserves editorial changes, still fixes matching sibling fields, and is idempotent', async () => {
        const rows = seedRows();
        const country = rows.get(argentina.id);
        if (!country) throw new Error('Missing Argentina row');
        // Keeping the old text as a substring must not trigger a replacement.
        country.description += ' Nota editorial.';
        country.seo.title = 'Título editorial';
        country.seo.keywords = ['palabra editorial'];
        const expectedCountry = {
            ...argentina,
            description: country.description,
            seo: { ...country.seo, description: argentina.seo.description }
        };
        const ctx = buildCtx(rows);

        const first = await up(ctx);
        const once = structuredClone(rows);
        const second = await up(ctx);

        expect(first.counts).toEqual({ fieldsUpdated: 5 });
        expect(once.get(argentina.id)).toEqual(expectedCountry);
        expect(second.counts).toEqual({ fieldsUpdated: 0 });
        expect(rows).toEqual(once);
    });

    it('leaves a changed SEO description and missing destinations alone', async () => {
        const rows = seedRows();
        const country = rows.get(argentina.id);
        if (!country) throw new Error('Missing Argentina row');
        country.seo.description += ' Nota editorial.';
        rows.delete(litoral.id);

        const result = await up(buildCtx(rows));

        expect(result.counts).toEqual({ fieldsUpdated: 4 });
        expect(country.seo.description).toBe(
            'Descubre Argentina: turismo, alojamiento y experiencias unicas en todo el pais. Nota editorial.'
        );
        expect(rows.has(litoral.id)).toBe(false);
    });
});
