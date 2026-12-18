import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { destinationFaqs, destinations } from '@repo/db/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
    type DestinationFieldFix,
    destinationFieldFixes,
    faqFixes,
    meta,
    up
} from '../../src/data-migrations/0235-hos-3150-destination-fact-fixes';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';

const DESTINATION_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/data/destination'
);

interface DestinationFixture {
    readonly id: string;
    readonly slug: string;
    readonly summary: string;
    readonly description: string;
    readonly seo?: Record<string, unknown>;
    readonly faqs: ReadonlyArray<{ readonly question: string; readonly answer: string }>;
}

const fixtures = new Map<string, DestinationFixture>(
    readdirSync(DESTINATION_DIR)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
            const fixture = JSON.parse(
                readFileSync(path.join(DESTINATION_DIR, file), 'utf-8')
            ) as DestinationFixture;
            return [fixture.id, fixture] as const;
        })
);

function readField(fixture: DestinationFixture, field: DestinationFieldFix['field']): string {
    if (field === 'summary') return fixture.summary;
    if (field === 'description') return fixture.description;
    const value = fixture.seo?.[field === 'seo.title' ? 'title' : 'description'];
    return typeof value === 'string' ? value : '';
}

/** Rebuilds the text a live DB was seeded with, by undoing this migration's fragments. */
function seededField(seedKey: string, field: DestinationFieldFix['field']): string {
    const fixture = fixtures.get(seedKey);
    if (!fixture) throw new Error(`Missing fixture ${seedKey}`);
    return destinationFieldFixes
        .filter((fix) => fix.seedKey === seedKey && fix.field === field)
        .reduce((value, fix) => value.split(fix.to).join(fix.from), readField(fixture, field));
}

describe('HOS-3150 destination fact fixes: baseline parity', () => {
    it('is a non-destructive required migration with work to do', () => {
        // Assert
        expect(meta).toEqual({
            name: '0235-hos-3150-destination-fact-fixes',
            group: 'required',
            destructive: false
        });
        expect(faqFixes.length).toBeGreaterThan(0);
        expect(destinationFieldFixes.length).toBeGreaterThan(0);
    });

    it.each(
        faqFixes.map((fix) => [`${fix.seedKey}#${fix.index}`, fix] as const)
    )('leaves FAQ %s in the baseline exactly as the migration writes it', (_label, fix) => {
        // Arrange
        const faq = fixtures.get(fix.seedKey)?.faqs[fix.index];

        // Assert
        expect(faq).toEqual({ ...faq, question: fix.question.to, answer: fix.answer.to });
        expect(fix.question.from !== fix.question.to || fix.answer.from !== fix.answer.to).toBe(
            true
        );
    });

    it.each(
        destinationFieldFixes.map((fix) => [`${fix.slug} ${fix.field}: ${fix.to}`, fix] as const)
    )('carries the corrected fragment in the baseline (%s)', (_label, fix) => {
        // Arrange
        const fixture = fixtures.get(fix.seedKey);
        const value = fixture ? readField(fixture, fix.field) : '';

        // Assert
        expect(fixture?.slug).toBe(fix.slug);
        expect(value).toContain(fix.to);
        expect(value).not.toContain(fix.from);
        // A replacement that re-contains its own source would match again on a re-run.
        expect(fix.to).not.toContain(fix.from);
    });
});

interface FaqRow {
    question: string;
    answer: string;
    questionI18n: unknown;
    answerI18n: unknown;
    updatedAt: Date | string;
    updatedById: string;
}

interface DestinationRow {
    summary: string;
    description: string;
    summaryI18n: unknown;
    descriptionI18n: unknown;
    seo: Record<string, unknown> | null;
    updatedAt: Date | string;
    updatedById: string;
}

const UNTOUCHED = 'seeded-at';
const dialect = new PgDialect();

/** Seeds every row the migration targets with the text a live DB holds before 0235. */
function seedRows() {
    const faqRows = new Map<string, FaqRow>();
    for (const fix of faqFixes) {
        faqRows.set(
            deterministicFixtureId({ seedKey: `destinationFaq:${fix.seedKey}:${fix.index}` }),
            {
                question: fix.question.from,
                answer: fix.answer.from,
                questionI18n: null,
                answerI18n: null,
                updatedAt: UNTOUCHED,
                updatedById: 'seed'
            }
        );
    }
    const destinationRows = new Map<string, DestinationRow>();
    for (const seedKey of new Set(destinationFieldFixes.map((fix) => fix.seedKey))) {
        const fixture = fixtures.get(seedKey);
        if (!fixture) throw new Error(`Missing fixture ${seedKey}`);
        destinationRows.set(deterministicFixtureId({ seedKey: `destination:${seedKey}` }), {
            summary: seededField(seedKey, 'summary'),
            description: seededField(seedKey, 'description'),
            summaryI18n: null,
            descriptionI18n: null,
            seo: fixture.seo
                ? {
                      ...fixture.seo,
                      title: seededField(seedKey, 'seo.title'),
                      description: seededField(seedKey, 'seo.description')
                  }
                : null,
            updatedAt: UNTOUCHED,
            updatedById: 'seed'
        });
    }
    return { faqRows, destinationRows };
}

/** In-memory stand-in for the drizzle calls 0235 makes, applying the WHERE guards it sends. */
function buildCtx(rows: ReturnType<typeof seedRows>) {
    const select = () => ({
        from: () => ({
            where: (condition: SQL) => ({
                limit: async () => {
                    const [id] = dialect.sqlToQuery(condition).params as string[];
                    const row = rows.destinationRows.get(id ?? '');
                    return row ? [{ ...row }] : [];
                }
            })
        })
    });
    const update = vi.fn((table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
            where: (condition: SQL) => ({
                returning: async () => {
                    const { sql: text, params } = dialect.sqlToQuery(condition);
                    const [id, ...guards] = params as unknown[];
                    if (table === destinationFaqs) {
                        const row = rows.faqRows.get(String(id));
                        if (
                            !row ||
                            row.question !== guards[0] ||
                            row.answer !== guards[1] ||
                            // Enforce only the translation guards the migration actually sends.
                            (text.includes('"question_i18n" is null') &&
                                row.questionI18n !== null) ||
                            (text.includes('"answer_i18n" is null') && row.answerI18n !== null)
                        ) {
                            return [];
                        }
                        Object.assign(row, values);
                        return [{ id }];
                    }
                    expect(table).toBe(destinations);
                    const row = rows.destinationRows.get(String(id));
                    if (!row) return [];
                    // Optimistic guard: the field must still hold the value that was read.
                    const field =
                        'seo' in values ? 'seo' : 'summary' in values ? 'summary' : 'description';
                    const current =
                        field === 'seo'
                            ? row.seo?.[String(guards[0])]
                            : row[field as 'summary' | 'description'];
                    if (!guards.includes(current)) return [];
                    if (field !== 'seo') expect(text).toContain(`"${field}_i18n" is null`);
                    Object.assign(row, values);
                    return [{ id }];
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

describe('HOS-3150 destination fact fixes: up()', () => {
    it('brings seeded rows to exactly the baseline text', async () => {
        // Arrange
        const rows = seedRows();
        const { ctx } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        for (const fix of faqFixes) {
            const row = rows.faqRows.get(
                deterministicFixtureId({ seedKey: `destinationFaq:${fix.seedKey}:${fix.index}` })
            );
            expect(row).toMatchObject({
                question: fix.question.to,
                answer: fix.answer.to,
                updatedById: 'migration-actor'
            });
        }
        for (const fix of destinationFieldFixes) {
            const row = rows.destinationRows.get(
                deterministicFixtureId({ seedKey: `destination:${fix.seedKey}` })
            );
            const fixture = fixtures.get(fix.seedKey);
            if (!row || !fixture) throw new Error(`Missing row ${fix.seedKey}`);
            const written =
                fix.field === 'summary'
                    ? row.summary
                    : fix.field === 'description'
                      ? row.description
                      : String(row.seo?.[fix.field === 'seo.title' ? 'title' : 'description']);
            expect(written).toBe(readField(fixture, fix.field));
            expect(row.updatedById).toBe('migration-actor');
        }
        expect(result.counts).toMatchObject({
            faqsUpdated: faqFixes.length,
            fragmentsUpdated: destinationFieldFixes.length
        });
    });

    it('writes nothing on a second run', async () => {
        // Arrange
        const rows = seedRows();
        await up(buildCtx(rows).ctx);
        const { ctx, update } = buildCtx(rows);

        // Act
        const result = await up(ctx);

        // Assert
        expect(update.mock.calls.filter(([table]) => table === destinations)).toHaveLength(0);
        expect(result.counts).toEqual({ faqsUpdated: 0, fieldsUpdated: 0, fragmentsUpdated: 0 });
    });

    it('fixes the old fragment inside a manually edited field and keeps the rest of the edit', async () => {
        // Arrange
        const rows = seedRows();
        const id = deterministicFixtureId({
            seedKey: 'destination:011-destination-concepcion-del-uruguay'
        });
        const row = rows.destinationRows.get(id);
        if (!row) throw new Error('Missing CdU row');
        row.description = `Nota del editor. ${row.description} Texto agregado por un operador.`;
        const fixture = fixtures.get('011-destination-concepcion-del-uruguay');

        // Act
        await up(buildCtx(rows).ctx);

        // Assert
        expect(row.description).toBe(
            `Nota del editor. ${fixture?.description} Texto agregado por un operador.`
        );
    });

    it('does not touch a row, nor its audit columns, when it holds no old fragment or is translated', async () => {
        // Arrange
        const rows = seedRows();
        const clean = rows.destinationRows.get(
            deterministicFixtureId({ seedKey: 'destination:022-destination-ceibas' })
        );
        const translated = rows.destinationRows.get(
            deterministicFixtureId({ seedKey: 'destination:020-destination-larroque' })
        );
        const translatedFaq = rows.faqRows.get(
            deterministicFixtureId({
                seedKey: 'destinationFaq:011-destination-concepcion-del-uruguay:0'
            })
        );
        if (!clean || !translated || !translatedFaq) throw new Error('Missing rows');
        clean.description = 'Descripción reescrita por un operador, sin el dato viejo.';
        translated.descriptionI18n = { es: translated.description, en: 'x', pt: 'y' };
        translatedFaq.answerI18n = { es: translatedFaq.answer, en: 'x', pt: 'y' };
        const translatedDescription = translated.description;
        const translatedAnswer = translatedFaq.answer;

        // Act
        await up(buildCtx(rows).ctx);

        // Assert
        expect(clean).toMatchObject({
            description: 'Descripción reescrita por un operador, sin el dato viejo.',
            updatedAt: UNTOUCHED,
            updatedById: 'seed'
        });
        expect(translated).toMatchObject({
            description: translatedDescription,
            updatedAt: UNTOUCHED,
            updatedById: 'seed'
        });
        expect(translatedFaq).toMatchObject({
            answer: translatedAnswer,
            updatedAt: UNTOUCHED,
            updatedById: 'seed'
        });
    });
});
