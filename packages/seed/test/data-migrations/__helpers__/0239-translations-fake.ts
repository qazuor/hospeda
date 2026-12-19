/**
 * Shared in-memory double for the 0239 (HOS-3097) migration tests: a minimal `ctx.db`
 * that runs the migration's compiled SQL conditions over `Map`s, plus payload lookups.
 */
import { destinationFaqs, destinations, events, posts } from '@repo/db/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { expect } from 'vitest';
import {
    type SourceCorrection,
    sourceCorrections,
    translationPayload
} from '../../../src/data-migrations/0239-hos-3097-translations';
import type { SeedMigrationCtx } from '../../../src/data-migrations/types';
import { deterministicFixtureId } from '../../../src/utils/deterministicFixtureId';

const dialect = new PgDialect();
export const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

export type Row = Record<string, unknown>;
export interface Live {
    readonly destinations: Map<string, Row>;
    readonly faqs: Map<string, Row>;
    readonly posts: Map<string, Row>;
    readonly events: Map<string, Row>;
}

function conditionDetails(condition: SQL): {
    readonly key: string;
    readonly excludesDeleted: boolean;
} {
    const { sql, params } = dialect.sqlToQuery(condition);
    if (typeof params[0] !== 'string') throw new Error('Missing text row key in SQL condition');
    return {
        key: params[0],
        excludesDeleted: sql.includes('"deleted_at" is null')
    };
}

/** Minimal ctx.db double which executes the migration's compiled SQL conditions in memory. */
export function buildCtx(live: Live): SeedMigrationCtx {
    const tables = new Map<PgTable, Map<string, Row>>([
        [destinations, live.destinations],
        [destinationFaqs, live.faqs],
        [posts, live.posts],
        [events, live.events]
    ]);
    const rowsFor = (table: PgTable): Map<string, Row> => {
        const rows = tables.get(table);
        if (!rows) throw new Error('Unexpected table');
        return rows;
    };
    return {
        actor: { id: ACTOR_ID },
        db: {
            select: (_selection: Record<string, unknown>) => ({
                from: (table: PgTable) => ({
                    where: (condition: SQL) => ({
                        for: async (mode: string) => {
                            expect(mode).toBe('update');
                            const { key, excludesDeleted } = conditionDetails(condition);
                            const row = rowsFor(table).get(key);
                            return row && (!excludesDeleted || row.deletedAt === null) ? [row] : [];
                        }
                    })
                })
            }),
            update: (table: PgTable) => ({
                set: (values: Row) => ({
                    where: (condition: SQL) => ({
                        returning: async () => {
                            const { key } = conditionDetails(condition);
                            const row = rowsFor(table).get(key);
                            if (!row) return [];
                            Object.assign(row, values);
                            return [{ id: row.id ?? 'written' }];
                        }
                    })
                })
            })
        }
    } as unknown as SeedMigrationCtx;
}

export function sourceRow(fields: Record<string, string>): Row {
    const row: Row = { deletedAt: null, translationMeta: {}, updatedAt: 'before' };
    for (const [field, value] of Object.entries(fields)) {
        row[field] = value;
        row[`${field}I18n`] = null;
    }
    return row;
}

export function liveFixture(): Live {
    const destination = translationPayload.destinations.find(({ slug }) => slug === 'ceibas');
    const post = translationPayload.posts.find(
        ({ slug }) => slug === 'como-llegar-costa-del-uruguay'
    );
    const event = translationPayload.events.find(
        ({ slug }) => slug === 'fiesta-nacional-playa-de-rio-2027'
    );
    if (!destination || !post || !event) throw new Error('Missing representative payload items');
    const faq = destination.faqs[0];
    if (!faq) throw new Error('Missing representative FAQ');
    return {
        destinations: new Map([
            [
                deterministicFixtureId({ seedKey: `destination:${destination.seedKey}` }),
                sourceRow({
                    summary: destination.summary.es,
                    description: destination.description.es
                })
            ]
        ]),
        faqs: new Map([
            [
                deterministicFixtureId({
                    seedKey: `destinationFaq:${destination.seedKey}:${faq.index}`
                }),
                sourceRow({ question: faq.question.es, answer: faq.answer.es })
            ]
        ]),
        posts: new Map([
            [
                post.slug,
                sourceRow({
                    title: post.title.es,
                    summary: post.summary.es,
                    content: post.content.es
                })
            ]
        ]),
        events: new Map([
            [
                event.slug,
                sourceRow({
                    name: event.name.es,
                    summary: event.summary.es,
                    description: event.description.es
                })
            ]
        ])
    };
}

export function snapshot(live: Live): Live {
    return structuredClone(live);
}

export function previousEs(kind: SourceCorrection['kind'], slug: string, field: string): string {
    const correction = sourceCorrections.find(
        (entry) => entry.kind === kind && entry.slug === slug && entry.field === field
    );
    if (!correction) throw new Error(`Missing correction ${kind}/${slug}/${field}`);
    return correction.previousEs;
}

export function payloadEs(correction: SourceCorrection): string | undefined {
    if (correction.kind === 'post') {
        const post = translationPayload.posts.find(({ slug }) => slug === correction.slug);
        const field = correction.field as 'title' | 'summary' | 'content';
        return post?.[field]?.es;
    }
    const destination = translationPayload.destinations.find(
        ({ slug }) => slug === correction.slug
    );
    if (!destination) return undefined;
    const faqMatch = /^faqs\[(\d+)]\.(question|answer)$/.exec(correction.field);
    if (faqMatch) {
        const faq = destination.faqs.find(({ index }) => index === Number(faqMatch[1]));
        return faq?.[faqMatch[2] as 'question' | 'answer'].es;
    }
    const field = correction.field as 'summary' | 'description';
    return destination[field]?.es;
}
