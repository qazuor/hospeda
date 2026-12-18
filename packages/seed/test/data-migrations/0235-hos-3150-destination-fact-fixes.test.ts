import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { destinationFaqs, destinations } from '@repo/db/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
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
    readonly seo?: { readonly title?: string; readonly description?: string };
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

function readField(fixture: DestinationFixture, field: string): string {
    if (field === 'summary') return fixture.summary;
    if (field === 'description') return fixture.description;
    if (field === 'seo.title') return fixture.seo?.title ?? '';
    return fixture.seo?.description ?? '';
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

interface CapturedUpdate {
    readonly table: unknown;
    readonly values: Record<string, unknown>;
    readonly where: { readonly sql: string; readonly params: readonly unknown[] };
}

function buildCtx({ matched }: { readonly matched: boolean }) {
    const dialect = new PgDialect();
    const updates: CapturedUpdate[] = [];
    const update = vi.fn((table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
            where: (condition: SQL) => ({
                returning: async () => {
                    updates.push({ table, values, where: dialect.sqlToQuery(condition) });
                    return matched ? [{ id: 'row' }] : [];
                }
            })
        })
    }));
    const ctx = {
        db: { update },
        actor: { id: 'migration-actor' },
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
    return { ctx, updates };
}

describe('HOS-3150 destination fact fixes: up()', () => {
    it('rewrites each FAQ only while its seeded text and empty translations are intact', async () => {
        // Arrange
        const { ctx, updates } = buildCtx({ matched: true });

        // Act
        await up(ctx);

        // Assert
        const faqUpdates = updates.filter(({ table }) => table === destinationFaqs);
        expect(faqUpdates).toHaveLength(faqFixes.length);
        faqFixes.forEach((fix, position) => {
            const captured = faqUpdates[position];
            expect(captured?.values).toMatchObject({
                question: fix.question.to,
                answer: fix.answer.to,
                updatedById: 'migration-actor'
            });
            expect(captured?.where.params).toEqual([
                deterministicFixtureId({ seedKey: `destinationFaq:${fix.seedKey}:${fix.index}` }),
                fix.question.from,
                fix.answer.from
            ]);
            expect(captured?.where.sql).toContain('"question_i18n" is null');
            expect(captured?.where.sql).toContain('"answer_i18n" is null');
        });
    });

    it('patches destination text by fragment, guarded by the old fragment', async () => {
        // Arrange
        const { ctx, updates } = buildCtx({ matched: true });

        // Act
        const result = await up(ctx);

        // Assert
        const fieldUpdates = updates.filter(({ table }) => table === destinations);
        expect(fieldUpdates).toHaveLength(destinationFieldFixes.length);
        destinationFieldFixes.forEach((fix, position) => {
            const captured = fieldUpdates[position];
            expect(captured?.where.params).toContain(
                deterministicFixtureId({ seedKey: `destination:${fix.seedKey}` })
            );
            expect(captured?.where.params).toContain(fix.from);
            expect(captured?.where.sql).toContain('strpos(');
            if (fix.field === 'summary' || fix.field === 'description') {
                expect(captured?.where.sql).toContain(`"${fix.field}_i18n" is null`);
            }
        });
        expect(result.counts).toEqual({
            faqsUpdated: faqFixes.length,
            fragmentsUpdated: destinationFieldFixes.length
        });
    });

    it('reports zero changes when no row still holds the seeded text', async () => {
        // Arrange
        const { ctx } = buildCtx({ matched: false });

        // Act
        const result = await up(ctx);

        // Assert
        expect(result.counts).toEqual({ faqsUpdated: 0, fragmentsUpdated: 0 });
    });
});
