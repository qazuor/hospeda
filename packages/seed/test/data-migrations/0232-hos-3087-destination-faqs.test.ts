import { destinationFaqs, destinations } from '@repo/db/schemas';
import { BaseFaqPublicSchema } from '@repo/schemas';
import { eq, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import argentina from '../../src/data/destination/100-destination-argentina.json';
import litoral from '../../src/data/destination/101-destination-litoral.json';
import entreRios from '../../src/data/destination/102-destination-entre-rios.json';
import departamentoUruguay from '../../src/data/destination/103-destination-departamento-uruguay.json';
import {
    destinationFaqBackfill,
    up
} from '../../src/data-migrations/0232-hos-3087-destination-faqs';
import { departmentsPayload } from '../../src/data-migrations/0237-hos-3154-entre-rios-departments';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import manifest from '../../src/manifest-required.json';

describe('HOS-3087 destination FAQ baseline and backfill', () => {
    it.each([
        argentina,
        litoral,
        entreRios
    ])('seeds the same four valid FAQs in both paths for $slug', (fixture) => {
        const entry = destinationFaqBackfill.find(({ seedKey }) => seedKey === fixture.id);
        const backfillFaqs = entry?.faqs.map(([question, answer, category]) => ({
            question,
            answer,
            category
        }));

        expect(manifest.destinations).toContain(`${fixture.id}.json`);
        expect(entry?.slug).toBe(fixture.slug);
        expect(fixture.faqs).toHaveLength(4);
        expect(new Set(fixture.faqs.map(({ question }) => question)).size).toBe(4);
        expect(backfillFaqs).toEqual(fixture.faqs);
        for (const faq of fixture.faqs) {
            expect(
                BaseFaqPublicSchema.pick({ question: true, answer: true }).safeParse(faq).success
            ).toBe(true);
        }
    });

    // HOS-3154 rewrote the Uruguay node's FAQs in the baseline, and 0237 carries that
    // change to live databases. 0237 only rewrites a FAQ that still holds the text this
    // backfill wrote, so its frozen `previousFaqs` must be exactly this backfill.
    it('hands the departamento-uruguay FAQs it wrote to 0237 as the seeded text', () => {
        const entry = destinationFaqBackfill.find(
            ({ seedKey }) => seedKey === departamentoUruguay.id
        );

        expect(manifest.destinations).toContain(`${departamentoUruguay.id}.json`);
        expect(entry?.slug).toBe(departamentoUruguay.slug);
        expect(entry?.faqs.map(([question, answer]) => ({ question, answer }))).toEqual(
            departmentsPayload.uruguay.previousFaqs
        );
        expect(departmentsPayload.uruguay.content.faqs).toEqual(
            departamentoUruguay.faqs.map(({ question, answer, category }) => ({
                question,
                answer,
                category
            }))
        );
    });
});

function buildCtx({ omitSlug }: { readonly omitSlug?: string } = {}) {
    const deletedAt = new Date('2026-01-01T00:00:00Z');
    const allDestinationRows = [
        { slug: 'argentina', id: 'empty-destination', deletedAt: null },
        { slug: 'litoral', id: 'edited-destination', deletedAt: null },
        { slug: 'entre-rios', id: 'destination-with-deleted-faq', deletedAt: null },
        { slug: 'departamento-uruguay', id: 'deleted-destination', deletedAt }
    ];
    const destinationRows = allDestinationRows.filter(({ slug }) => slug !== omitSlug);
    const faqRows = [
        { id: 'editorial-faq', destinationId: 'edited-destination', deletedAt: null },
        { id: 'removed-faq', destinationId: 'destination-with-deleted-faq', deletedAt }
    ];
    const dialect = new PgDialect();
    const select = () => ({
        from: (table: typeof destinations | typeof destinationFaqs) => ({
            where: (condition: SQL) => ({
                limit: async (count: number) => {
                    const query = dialect.sqlToQuery(condition);
                    const [key] = query.params;
                    const column =
                        table === destinations ? destinations.slug : destinationFaqs.destinationId;
                    // Reject extra predicates rather than silently ignoring a soft-delete filter.
                    expect(query).toEqual(dialect.sqlToQuery(eq(column, key)));
                    return (
                        table === destinations
                            ? destinationRows.filter(({ slug }) => slug === key)
                            : faqRows.filter(({ destinationId }) => destinationId === key)
                    ).slice(0, count);
                }
            })
        })
    });
    const values = vi.fn((rows: Array<typeof destinationFaqs.$inferInsert>) => ({
        onConflictDoNothing: () => ({
            returning: async () => {
                const inserted = rows.filter(({ id }) => !faqRows.some((row) => row.id === id));
                for (const { id, destinationId } of inserted) {
                    if (!id) throw new Error('Expected a deterministic FAQ id');
                    faqRows.push({ id, destinationId, deletedAt: null });
                }
                return inserted.map(({ id }) => ({ id }));
            }
        })
    }));
    const insert = vi.fn((table: typeof destinationFaqs) => {
        expect(table).toBe(destinationFaqs);
        return { values };
    });
    const ctx = {
        db: { select, insert },
        actor: { id: 'migration-actor' },
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;

    return { ctx, insert, values };
}

describe('HOS-3087 destination FAQ migration up()', () => {
    it('inserts only for the active destination with no FAQ rows', async () => {
        const { ctx, insert, values } = buildCtx();

        const result = await up(ctx);

        expect(insert).toHaveBeenCalledTimes(1);
        expect(values).toHaveBeenCalledWith(
            argentina.faqs.map((faq, displayOrder) =>
                expect.objectContaining({
                    ...faq,
                    destinationId: 'empty-destination',
                    displayOrder
                })
            )
        );
        expect(result.summary).toBe('Inserted 4 destination FAQs');
    });

    it('skips a destination the database never received instead of failing', async () => {
        const { ctx, insert } = buildCtx({ omitSlug: 'argentina' });

        const result = await up(ctx);

        expect(insert).not.toHaveBeenCalled();
        expect(result.summary).toBe('Inserted 0 destination FAQs');
    });

    it('does not attempt any inserts on a second run against the same data', async () => {
        const { ctx, insert } = buildCtx();
        await up(ctx);
        insert.mockClear();

        const second = await up(ctx);

        expect(insert).not.toHaveBeenCalled();
        expect(second.summary).toBe('Inserted 0 destination FAQs');
    });
});
