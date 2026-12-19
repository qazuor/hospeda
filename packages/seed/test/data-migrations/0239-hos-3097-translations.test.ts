import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { destinationFaqs, destinations, events, posts } from '@repo/db/schemas';
import { DestinationFaqSchema, DestinationSchema, EventSchema, PostSchema } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import type { SQL } from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { EVENTS as CONFIRMED_EVENTS } from '../../src/data-migrations/0027-add-confirmed-events-entre-rios-2026';
import { EVENTS as ESTIMATED_EVENTS } from '../../src/data-migrations/0028-add-estimated-events-entre-rios';
import { meta, translationPayload, up } from '../../src/data-migrations/0239-hos-3097-translations';
import type { SeedMigrationCtx } from '../../src/data-migrations/types';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';

const dialect = new PgDialect();
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';

type Row = Record<string, unknown>;
interface Live {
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
function buildCtx(live: Live): SeedMigrationCtx {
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

function sourceRow(fields: Record<string, string>): Row {
    const row: Row = { deletedAt: null, translationMeta: {}, updatedAt: 'before' };
    for (const [field, value] of Object.entries(fields)) {
        row[field] = value;
        row[`${field}I18n`] = null;
    }
    return row;
}

function liveFixture(): Live {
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

function snapshot(live: Live): Live {
    return structuredClone(live);
}

describe('0239 HOS-3097 payload and baseline', () => {
    it('is a non-destructive required content-only migration with the exact measured scope', () => {
        expect(meta).toEqual({
            name: '0239-hos-3097-translations',
            group: 'required',
            destructive: false,
            contentOnly: true
        });
        expect(translationPayload.destinations).toHaveLength(29);
        expect(translationPayload.destinations.flatMap(({ faqs }) => faqs)).toHaveLength(146);
        expect(translationPayload.posts).toHaveLength(5);
        expect(translationPayload.events).toHaveLength(16);
        const departments = translationPayload.destinations
            .filter(({ seedKey }) => seedKey.includes('departamento-'))
            .map(({ slug }) => slug)
            .sort();
        expect(departments).toEqual(
            [
                'departamento-colon',
                'departamento-concordia',
                'departamento-federacion',
                'departamento-gualeguay',
                'departamento-gualeguaychu',
                'departamento-islas-del-ibicuy',
                'departamento-san-salvador',
                'departamento-tala',
                'departamento-uruguay',
                'departamento-villaguay'
            ].sort()
        );
    });

    it('matches every destination baseline fixture and its FAQ translations exactly', () => {
        for (const item of translationPayload.destinations) {
            const fixture = JSON.parse(
                readFileSync(
                    resolve(__dirname, `../../src/data/destination/${item.seedKey}.json`),
                    'utf8'
                )
            );
            expect(fixture.summaryI18n, item.slug).toEqual(item.summary);
            expect(fixture.descriptionI18n, item.slug).toEqual(item.description);
            expect(fixture.faqs, item.slug).toHaveLength(item.faqs.length);
            for (const faq of item.faqs) {
                expect(
                    fixture.faqs[faq.index].questionI18n,
                    `${item.slug} FAQ ${faq.index}`
                ).toEqual(faq.question);
                expect(fixture.faqs[faq.index].answerI18n, `${item.slug} FAQ ${faq.index}`).toEqual(
                    faq.answer
                );
            }
            for (const field of ['summary', 'description'] as const) {
                for (const locale of ['pt', 'en'] as const) {
                    expect(fixture.translationMeta[field][locale]).toMatchObject({
                        autoTranslated: true,
                        provider: 'agent',
                        model: 'kimi-k3.1-pro',
                        sourceHash: computeTranslationSourceHash({ text: item[field].es }).hash
                    });
                }
            }
        }
    });

    it('matches every post and event Spanish source from 0025, 0027 and 0028 exactly', () => {
        const postDirectory = resolve(__dirname, '../../src/data-migrations/data/real-blog-posts');
        const postSources = readdirSync(postDirectory)
            .filter((file) => file.endsWith('.json'))
            .map(
                (file) =>
                    JSON.parse(readFileSync(resolve(postDirectory, file), 'utf8')) as {
                        readonly slug: string;
                        readonly title: string;
                        readonly summary: string;
                        readonly content: string;
                    }
            );
        const postsBySlug = new Map(postSources.map((source) => [source.slug, source]));

        for (const item of translationPayload.posts) {
            const source = postsBySlug.get(item.slug);
            if (!source) throw new Error(`Missing 0025 source for post: ${item.slug}`);
            expect(item.title.es, `${item.slug} title`).toBe(source.title);
            expect(item.summary.es, `${item.slug} summary`).toBe(source.summary);
            expect(item.content.es, `${item.slug} content`).toBe(source.content);
        }

        const eventsBySlug = new Map(
            [...CONFIRMED_EVENTS, ...ESTIMATED_EVENTS].map((source) => [source.slug, source])
        );
        for (const item of translationPayload.events) {
            const source = eventsBySlug.get(item.slug);
            if (!source) throw new Error(`Missing 0027/0028 source for event: ${item.slug}`);
            expect(item.name.es, `${item.slug} name`).toBe(source.name);
            expect(item.summary.es, `${item.slug} summary`).toBe(source.summary);
            expect(item.description.es, `${item.slug} description`).toBe(source.description);
        }
    });

    it('passes the entity and FAQ Zod bounds for every locale', () => {
        const destinationSchema = DestinationSchema.pick({
            summary: true,
            description: true,
            summaryI18n: true,
            descriptionI18n: true,
            translationMeta: true
        });
        for (const item of translationPayload.destinations) {
            const fixture = JSON.parse(
                readFileSync(
                    resolve(__dirname, `../../src/data/destination/${item.seedKey}.json`),
                    'utf8'
                )
            );
            expect(destinationSchema.safeParse(fixture).error?.issues ?? [], item.slug).toEqual([]);
            const faqSchema = DestinationFaqSchema.pick({
                question: true,
                answer: true,
                questionI18n: true,
                answerI18n: true
            });
            for (const faq of fixture.faqs) {
                expect(faqSchema.safeParse(faq).error?.issues ?? [], item.slug).toEqual([]);
            }
        }
        const postSchema = PostSchema.pick({
            title: true,
            summary: true,
            content: true,
            titleI18n: true,
            summaryI18n: true,
            contentI18n: true
        });
        for (const item of translationPayload.posts) {
            const row = {
                title: item.title.es,
                summary: item.summary.es,
                content: item.content.es,
                titleI18n: item.title,
                summaryI18n: item.summary,
                contentI18n: item.content
            };
            expect(postSchema.safeParse(row).error?.issues ?? [], item.slug).toEqual([]);
        }
        const eventSchema = EventSchema.pick({
            name: true,
            summary: true,
            description: true,
            nameI18n: true,
            summaryI18n: true,
            descriptionI18n: true
        });
        for (const item of translationPayload.events) {
            const row = {
                name: item.name.es,
                summary: item.summary.es,
                description: item.description.es,
                nameI18n: item.name,
                summaryI18n: item.summary,
                descriptionI18n: item.description
            };
            expect(eventSchema.safeParse(row).error?.issues ?? [], item.slug).toEqual([]);
            expect(item.name).toEqual({ es: item.name.es, pt: item.name.es, en: item.name.es });
        }
    });
});

describe('0239 HOS-3097 up()', () => {
    it('translates one row per entity type and a FAQ, then changes zero rows on a second run', async () => {
        const live = liveFixture();
        const first = await up(buildCtx(live));
        const afterFirst = snapshot(live);
        const second = await up(buildCtx(live));

        expect(first.counts).toMatchObject({
            contentRowsUpdated: 3,
            destinationFaqsUpdated: 1,
            pairsWritten: 20
        });
        expect(second.counts).toMatchObject({
            contentRowsUpdated: 0,
            destinationFaqsUpdated: 0,
            pairsWritten: 0
        });
        expect(snapshot(live)).toEqual(afterFirst);

        const destination = translationPayload.destinations.find(({ slug }) => slug === 'ceibas');
        const destinationRow = [...live.destinations.values()][0];
        expect(destinationRow).toMatchObject({
            summaryI18n: destination?.summary,
            descriptionI18n: destination?.description,
            updatedById: ACTOR_ID
        });
        expect(destinationRow?.translationMeta).toMatchObject({
            summary: { pt: { autoTranslated: true, provider: 'agent' } }
        });
        const post = translationPayload.posts.find(
            ({ slug }) => slug === 'como-llegar-costa-del-uruguay'
        );
        expect([...live.posts.values()][0]).toMatchObject({
            titleI18n: post?.title,
            summaryI18n: post?.summary,
            contentI18n: post?.content
        });
        const event = translationPayload.events.find(
            ({ slug }) => slug === 'fiesta-nacional-playa-de-rio-2027'
        );
        expect([...live.events.values()][0]).toMatchObject({
            nameI18n: event?.name,
            summaryI18n: event?.summary,
            descriptionI18n: event?.description
        });
        expect([...live.faqs.values()][0]).toMatchObject({
            questionI18n: destination?.faqs[0]?.question,
            answerI18n: destination?.faqs[0]?.answer
        });
    });

    it('preserves edited translations and Spanish sources while still filling eligible siblings', async () => {
        const live = liveFixture();
        const destination = translationPayload.destinations.find(({ slug }) => slug === 'ceibas');
        if (!destination) throw new Error('Missing Ceibas');
        const destinationRow = [...live.destinations.values()][0];
        if (!destinationRow) throw new Error('Missing destination row');
        destinationRow.summaryI18n = {
            es: destination.summary.es,
            pt: 'Resumo editado por uma pessoa',
            en: destination.summary.es
        };
        destinationRow.translationMeta = {
            summary: {
                pt: {
                    autoTranslated: false,
                    translatedAt: '2026-12-01T00:00:00.000Z'
                }
            }
        };
        destinationRow.description = 'Fuente editorial cambiada';
        const postRow = [...live.posts.values()][0];
        if (!postRow) throw new Error('Missing post row');
        postRow.titleI18n = {
            es: translationPayload.posts[0]?.title.es ?? '',
            pt: 'Título editado',
            en: 'Edited title'
        };
        const editedPostBefore = structuredClone(postRow);

        await up(buildCtx(live));

        expect(destinationRow.summaryI18n).toEqual({
            es: destination.summary.es,
            pt: 'Resumo editado por uma pessoa',
            en: destination.summary.en
        });
        expect(destinationRow.translationMeta).toMatchObject({
            summary: {
                pt: { autoTranslated: false },
                en: { autoTranslated: true, provider: 'agent' }
            }
        });
        expect(destinationRow.descriptionI18n).toBeNull();
        const post = translationPayload.posts.find(
            ({ slug }) => slug === 'como-llegar-costa-del-uruguay'
        );
        expect(postRow.titleI18n).toEqual(editedPostBefore.titleI18n);
        expect(postRow).toMatchObject({
            summaryI18n: post?.summary,
            contentI18n: post?.content
        });
    });

    it('replaces a locale that still mirrors Spanish but never touches a soft-deleted row', async () => {
        const live = liveFixture();
        const destination = translationPayload.destinations.find(({ slug }) => slug === 'ceibas');
        if (!destination) throw new Error('Missing Ceibas');
        const row = [...live.destinations.values()][0];
        if (!row) throw new Error('Missing destination row');
        row.summaryI18n = {
            es: destination.summary.es,
            pt: destination.summary.es,
            en: destination.summary.es
        };
        const postRow = [...live.posts.values()][0];
        if (!postRow) throw new Error('Missing post row');
        postRow.deletedAt = new Date('2026-12-01T00:00:00.000Z');
        const deletedBefore = structuredClone(postRow);

        await up(buildCtx(live));

        expect(row.summaryI18n).toEqual(destination.summary);
        expect(postRow).toEqual(deletedBefore);
    });
});
