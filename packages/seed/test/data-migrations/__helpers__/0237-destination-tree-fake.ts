/**
 * In-memory stand-in for the live destination tree that 0237 (HOS-3154) migrates:
 * the rows a database held before the change, and a drizzle fake that evaluates
 * the SQL the migration really sends.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { destinationFaqs, destinations } from '@repo/db/schemas';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { expect } from 'vitest';
import {
    departmentsPayload,
    destinationFaqIdFor,
    destinationIdFor
} from '../../../src/data-migrations/0237-hos-3154-entre-rios-departments';
import type { SeedMigrationCtx } from '../../../src/data-migrations/types';
import {
    preProcessDestination,
    resetDestinationHierarchyCache
} from '../../../src/required/destinations.seed.js';
import type { SeedContext } from '../../../src/utils/seedContext.js';
import { fixtureBeforeHos3097 } from './hos-3097-source-corrections';

const SEED_SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../src');
export const URUGUAY_KEY = '103-destination-departamento-uruguay';
export const ORIGINAL_SUMMARY =
    'Departamento entrerriano sobre el rio Uruguay con rica historia y turismo consolidado';
export const HOS_3153_SUMMARY =
    'Departamento entrerriano sobre el río Uruguay con rica historia y turismo consolidado.';

export interface Fixture {
    id: string;
    slug: string;
    name: string;
    summary: string;
    description: string;
    destinationType: string;
    parentDestinationId?: string;
    seo?: Record<string, unknown>;
    faqs?: Array<{ question: string; answer: string; category?: string }>;
    level?: number;
    path?: string;
    pathIds?: string;
}

const manifestFiles = (
    JSON.parse(readFileSync(join(SEED_SRC_DIR, 'manifest-required.json'), 'utf-8')) as Record<
        string,
        string[]
    >
).destinations as string[];
// 0237 parity is with the Spanish the baseline held before 0239 reworded it (HOS-3097 R2).
const loadFixture = (file: string): Fixture =>
    fixtureBeforeHos3097(
        JSON.parse(readFileSync(join(SEED_SRC_DIR, 'data/destination', file), 'utf-8')) as Fixture
    );
export const baseline = new Map(
    manifestFiles.map((file) => [loadFixture(file).id, loadFixture(file)])
);

/** The hierarchy the CURRENT baseline seeds, computed by the real seed pre-processor. */
export async function seededHierarchy(): Promise<Map<string, Fixture>> {
    resetDestinationHierarchyCache();
    const out = new Map<string, Fixture>();
    for (const file of manifestFiles) {
        const fixture = loadFixture(file);
        await preProcessDestination(fixture, {} as SeedContext);
        out.set(fixture.id, fixture);
    }
    resetDestinationHierarchyCache();
    return out;
}

export interface DestinationRow {
    id: string;
    slug: string;
    name: string;
    destinationType: string;
    parentDestinationId: string | null;
    path: string;
    pathIds: string;
    level: number;
    summary: string;
    description: string;
    summaryI18n: unknown;
    descriptionI18n: unknown;
    seo: unknown;
    deletedAt: Date | null;
    updatedAt: unknown;
    updatedById: string;
    [key: string]: unknown;
}

interface FaqRow {
    id: string;
    destinationId: string;
    question: string;
    answer: string;
    category: string | null;
    questionI18n: unknown;
    answerI18n: unknown;
    displayOrder: number;
    updatedAt: unknown;
    updatedById: string;
    [key: string]: unknown;
}

const UNTOUCHED = 'seeded-at';
export const ACTOR = 'migration-actor';

/**
 * A live database as it was seeded BEFORE this change: the four upper nodes, the
 * 22 cities all under the Uruguay node, its original text and its four FAQs.
 */
export function liveRowsBeforeMigration({ uruguaySummary = ORIGINAL_SUMMARY } = {}) {
    const rows = new Map<string, DestinationRow>();
    const add = (seedKey: string, parent: DestinationRow | null) => {
        const fixture = baseline.get(seedKey);
        if (!fixture) throw new Error(`Missing ${seedKey}`);
        const id = destinationIdFor(seedKey);
        const row: DestinationRow = {
            id,
            slug: fixture.slug,
            name: fixture.name,
            destinationType: fixture.destinationType,
            parentDestinationId: parent?.id ?? null,
            path: parent ? `${parent.path}/${fixture.slug}` : `/${fixture.slug}`,
            pathIds: parent ? [parent.pathIds, parent.id].filter(Boolean).join('/') : '',
            level: parent ? parent.level + 1 : 0,
            summary: fixture.summary,
            description: fixture.description,
            summaryI18n: null,
            descriptionI18n: null,
            seo: fixture.seo ?? null,
            deletedAt: null,
            updatedAt: UNTOUCHED,
            updatedById: 'seed'
        };
        rows.set(id, row);
        return row;
    };
    const argentina = add('100-destination-argentina', null);
    const litoral = add('101-destination-litoral', argentina);
    const entreRios = add('102-destination-entre-rios', litoral);
    const uruguay = add(URUGUAY_KEY, entreRios);
    uruguay.summary = uruguaySummary;
    uruguay.description = 'Seeded description';
    uruguay.seo = { title: 'Departamento Uruguay - Turismo y Alojamiento' };
    for (const fixture of baseline.values()) {
        if (fixture.destinationType === 'CITY') add(fixture.id, uruguay);
    }
    const faqRows = new Map<string, FaqRow>();
    departmentsPayload.uruguay.previousFaqs.forEach((faq, index) => {
        const id = destinationFaqIdFor(URUGUAY_KEY, index);
        faqRows.set(id, {
            id,
            destinationId: uruguay.id,
            question: faq.question,
            answer: faq.answer,
            category: 'Seeded',
            questionI18n: null,
            answerI18n: null,
            displayOrder: index,
            updatedAt: UNTOUCHED,
            updatedById: 'seed'
        });
    });
    return { rows, faqRows };
}

export type Live = ReturnType<typeof liveRowsBeforeMigration>;

const dialect = new PgDialect();

const COLUMNS: Readonly<Record<string, string>> = {
    id: 'id',
    slug: 'slug',
    path: 'path',
    summary: 'summary',
    parent_destination_id: 'parentDestinationId',
    question: 'question',
    answer: 'answer',
    question_i18n: 'questionI18n',
    answer_i18n: 'answerI18n'
};

/**
 * Evaluates the compiled WHERE the migration sends. Understands only the clause
 * shapes listed here and throws on anything else, so the test checks the real
 * condition instead of re-implementing it.
 */
function matches(condition: SQL, row: Record<string, unknown>): boolean {
    const { sql: text, params } = dialect.sqlToQuery(condition);
    const param = (n: string) => params[Number(n) - 1];
    const value = (column: string) => {
        const key = COLUMNS[column];
        if (!key) throw new Error(`Unknown column in WHERE: ${column}`);
        return row[key];
    };
    return text
        .replace(/^\((.*)\)$/s, '$1')
        .split(' and ')
        .every((raw) => {
            const clause = raw.trim().replace(/^\((.*)\)$/s, '$1');
            let m = clause.match(/^"\w+"\."(\w+)" = \$(\d+)$/);
            if (m?.[1] && m[2]) return value(m[1]) === param(m[2]);
            m = clause.match(/^"\w+"\."(\w+)" is null$/);
            if (m?.[1]) return value(m[1]) === null || value(m[1]) === undefined;
            m = clause.match(/^"\w+"\."(\w+)" in \((.+)\)$/);
            if (m?.[1] && m[2]) {
                const options = m[2].split(', ').map((p) => param(p.replace('$', '')));
                return options.includes(value(m[1]));
            }
            m = clause.match(/^starts_with\("destinations"\."path", \$(\d+)\)$/);
            if (m?.[1]) return String(row.path).startsWith(String(param(m[1])));
            throw new Error(`Unsupported WHERE clause: ${clause}`);
        });
}

/** Applies a `prefix || substr(column, n::int)` SET expression. */
function applyPrefixSet(expression: SQL, current: string): string {
    const { sql: text, params } = dialect.sqlToQuery(expression);
    expect(text).toMatch(/^\$1 \|\| substr\("destinations"\."(path|path_ids)", \$2::int\)$/);
    return `${String(params[0])}${current.slice(Number(params[1]) - 1)}`;
}

/** In-memory stand-in for the drizzle calls 0237 makes, evaluating the SQL it sends. */
export function buildCtx(live: Live) {
    const tableRows = (table: unknown) => {
        if (table === destinations) return live.rows as Map<string, Record<string, unknown>>;
        if (table === destinationFaqs) return live.faqRows as Map<string, Record<string, unknown>>;
        throw new Error('Unexpected table');
    };
    const select = () => ({
        from: (table: unknown) => ({
            where: (condition: SQL) => ({
                limit: async () =>
                    [...tableRows(table).values()]
                        .filter((row) => matches(condition, row))
                        .map((row) => ({ ...row }))
            })
        })
    });
    const insert = (table: unknown) => ({
        values: (values: Record<string, unknown> | Record<string, unknown>[]) => ({
            onConflictDoNothing: () => ({
                returning: async () => {
                    const store = tableRows(table);
                    const inserted: Array<{ id: unknown }> = [];
                    for (const value of Array.isArray(values) ? values : [values]) {
                        const clash = [...store.values()].some(
                            (row) =>
                                row.id === value.id ||
                                (table === destinations &&
                                    (row.slug === value.slug || row.path === value.path))
                        );
                        if (clash) continue;
                        store.set(String(value.id), {
                            summaryI18n: null,
                            descriptionI18n: null,
                            questionI18n: null,
                            answerI18n: null,
                            deletedAt: null,
                            ...value
                        });
                        inserted.push({ id: value.id });
                    }
                    return inserted;
                }
            })
        })
    });
    const update = (table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
            where: (condition: SQL) => ({
                returning: async () => {
                    const written: Array<{ id: unknown }> = [];
                    for (const row of tableRows(table).values()) {
                        if (!matches(condition, row)) continue;
                        for (const [key, value] of Object.entries(values)) {
                            row[key] =
                                value && typeof value === 'object' && 'getSQL' in value
                                    ? applyPrefixSet(value as SQL, String(row[key]))
                                    : value;
                        }
                        written.push({ id: row.id });
                    }
                    return written;
                }
            })
        })
    });
    return {
        db: { select, insert, update },
        actor: { id: ACTOR },
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
}

export const snapshot = (live: Live) => structuredClone({ rows: live.rows, faqRows: live.faqRows });
