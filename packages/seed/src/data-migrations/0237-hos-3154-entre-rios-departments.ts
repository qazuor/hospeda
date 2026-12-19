/**
 * @fileoverview
 * Data migration: 0237-hos-3154-entre-rios-departments
 *
 * HOS-3154: every one of the 22 seeded Entre Ríos cities hung from a single
 * "Departamento Uruguay" node, so 19 of them published a false department in the
 * internal hierarchy (`path`, `pathIds`) and wherever it is rendered. Only
 * Concepción del Uruguay, Caseros and San Justo really belong to the Uruguay
 * department (DGEC Entre Ríos, Cuadro 3, Censo 2022).
 *
 * The baseline fixtures under `src/data/destination/` now carry the real tree, and
 * this migration brings already-seeded databases to it:
 *
 * 1. Creates the 9 missing department nodes (104-112) under Entre Ríos with their
 *    deterministic ids, hierarchy fields computed from Entre Ríos' LIVE row, and
 *    their FAQs. `ON CONFLICT DO NOTHING` makes a re-run a no-op; FAQs are only
 *    written for a department this run actually created.
 * 2. Moves the 19 cities to their department, only while a city still hangs from
 *    the Uruguay node, recomputing `parentDestinationId`/`path`/`pathIds`/`level`
 *    and cascading the new prefixes to any descendant (towns or neighborhoods an
 *    editor may have added). An editor who already moved a city is left alone.
 * 3. Rewrites the Uruguay node's summary, description and SEO only while its
 *    summary still holds one of the two seeded texts (the original one, or the
 *    HOS-3153 one with accent and period). Its stale translations are cleared,
 *    because a translated summary wins over the Spanish column on every locale.
 *    Its seeded FAQs are rewritten one by one only while they still hold the
 *    seeded text and carry no translation; the fifth FAQ is inserted.
 *
 * The frozen payload lives in `data/0237-hos-3154-entre-rios-departments.json`, so
 * later fixture edits never change what this migration does.
 */
import { destinationFaqs, destinations } from '@repo/db/schemas';
import {
    computeHierarchyLevel,
    computeHierarchyPath,
    computeHierarchyPathIds
} from '@repo/service-core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import payload from './data/0237-hos-3154-entre-rios-departments.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity: a non-destructive `required` hierarchy and content correction. */
export const meta = {
    name: '0237-hos-3154-entre-rios-departments',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Seed key of the province every department hangs from. */
export const ENTRE_RIOS_SEED_KEY = '102-destination-entre-rios';

/** One seeded FAQ, as written to `destination_faqs`. */
export interface DepartmentFaq {
    readonly question: string;
    readonly answer: string;
    readonly category: string;
}

/** SEO block written to a department. */
export interface DepartmentSeo {
    readonly title: string;
    readonly description: string;
    readonly keywords: readonly string[];
}

/** A department node to create when absent. */
export interface DepartmentNode {
    readonly seedKey: string;
    readonly slug: string;
    readonly name: string;
    readonly summary: string;
    readonly description: string;
    readonly location: Record<string, unknown>;
    readonly media: Record<string, unknown>;
    readonly seo: DepartmentSeo;
    readonly faqs: readonly DepartmentFaq[];
}

/** A city to move from the Uruguay node to its real department. */
export interface CityReassignment {
    readonly citySeedKey: string;
    readonly citySlug: string;
    readonly departmentSeedKey: string;
}

/** The Uruguay node rewrite and its guards. */
export interface UruguayRewrite {
    readonly seedKey: string;
    readonly previousSummaries: readonly string[];
    readonly previousFaqs: ReadonlyArray<{ readonly question: string; readonly answer: string }>;
    readonly content: {
        readonly summary: string;
        readonly description: string;
        readonly seo: DepartmentSeo;
        readonly faqs: readonly DepartmentFaq[];
    };
}

/** Frozen payload of this migration. */
export const departmentsPayload = payload as unknown as {
    readonly departments: readonly DepartmentNode[];
    readonly uruguay: UruguayRewrite;
    readonly reassignments: readonly CityReassignment[];
};

/** Deterministic id of a `required` destination fixture. */
export const destinationIdFor = (seedKey: string): string =>
    deterministicFixtureId({ seedKey: `destination:${seedKey}` });

/** Deterministic id of the FAQ at `index` of a `required` destination fixture. */
export const destinationFaqIdFor = (seedKey: string, index: number): string =>
    deterministicFixtureId({ seedKey: `destinationFaq:${seedKey}:${index}` });

/** Hierarchy columns read from a live destination row. */
interface HierarchyRow {
    readonly id: string;
    readonly slug: string;
    readonly parentDestinationId: string | null;
    readonly path: string;
    readonly pathIds: string;
    readonly level: number;
    readonly deletedAt: Date | null;
}

type InsertDestination = typeof destinations.$inferInsert;

/** Reads the hierarchy columns of one destination, or `undefined` when absent. */
async function readHierarchy({
    ctx,
    id
}: {
    readonly ctx: SeedMigrationCtx;
    readonly id: string;
}): Promise<HierarchyRow | undefined> {
    const [row] = (await ctx.db
        .select({
            id: destinations.id,
            slug: destinations.slug,
            parentDestinationId: destinations.parentDestinationId,
            path: destinations.path,
            pathIds: destinations.pathIds,
            level: destinations.level,
            deletedAt: destinations.deletedAt
        })
        .from(destinations)
        .where(eq(destinations.id, id))
        .limit(1)) as unknown as HierarchyRow[];
    return row;
}

/** Hierarchy fields of a direct child of `parent`. */
function childHierarchy({
    parent,
    slug
}: {
    readonly parent: HierarchyRow;
    readonly slug: string;
}) {
    return {
        level: computeHierarchyLevel({ parentLevel: parent.level }),
        path: computeHierarchyPath({ parentPath: parent.path, slug }),
        pathIds: computeHierarchyPathIds({ parentPathIds: parent.pathIds, parentId: parent.id })
    };
}

/** Inserts the FAQs of a freshly created destination. */
async function insertFaqs({
    ctx,
    seedKey,
    destinationId,
    faqs,
    fromIndex,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly seedKey: string;
    readonly destinationId: string;
    readonly faqs: readonly DepartmentFaq[];
    readonly fromIndex: number;
    readonly now: Date;
}): Promise<number> {
    const rows = faqs
        .map((faq, index) => ({ faq, index }))
        .filter(({ index }) => index >= fromIndex)
        .map(({ faq, index }) => ({
            id: destinationFaqIdFor(seedKey, index),
            destinationId,
            question: faq.question,
            answer: faq.answer,
            category: faq.category,
            displayOrder: index,
            createdAt: now,
            updatedAt: now,
            createdById: ctx.actor.id,
            updatedById: ctx.actor.id
        }));
    if (rows.length === 0) return 0;
    const inserted = await ctx.db
        .insert(destinationFaqs)
        .values(rows)
        .onConflictDoNothing()
        .returning({ id: destinationFaqs.id });
    return inserted.length;
}

/** Creates the department nodes that do not exist yet. */
async function createDepartments({
    ctx,
    entreRios,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly entreRios: HierarchyRow;
    readonly now: Date;
}): Promise<{ readonly departmentsCreated: number; readonly faqsCreated: number }> {
    let departmentsCreated = 0;
    let faqsCreated = 0;
    for (const department of departmentsPayload.departments) {
        const id = destinationIdFor(department.seedKey);
        const values: InsertDestination = {
            id,
            parentDestinationId: entreRios.id,
            destinationType: 'DEPARTMENT',
            ...childHierarchy({ parent: entreRios, slug: department.slug }),
            slug: department.slug,
            name: department.name,
            summary: department.summary,
            description: department.description,
            location: department.location as unknown as InsertDestination['location'],
            media: department.media as unknown as InsertDestination['media'],
            seo: department.seo as unknown as InsertDestination['seo'],
            isFeatured: false,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE',
            moderationState: 'APPROVED',
            createdAt: now,
            updatedAt: now,
            createdById: ctx.actor.id,
            updatedById: ctx.actor.id
        };
        // No conflict target: an existing id (a re-run) or a slug/path an editor
        // already took both skip the row instead of aborting the batch.
        const inserted = await ctx.db
            .insert(destinations)
            .values(values)
            .onConflictDoNothing()
            .returning({ id: destinations.id });
        if (inserted.length === 0) continue;
        departmentsCreated += 1;
        faqsCreated += await insertFaqs({
            ctx,
            seedKey: department.seedKey,
            destinationId: id,
            faqs: department.faqs,
            fromIndex: 0,
            now
        });
    }
    return { departmentsCreated, faqsCreated };
}

/**
 * Moves one city under its department and cascades the new prefixes to its
 * descendants. Returns how many rows moved (0 when a guard skipped it).
 */
async function moveCity({
    ctx,
    reassignment,
    entreRiosId,
    uruguayId,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly reassignment: CityReassignment;
    readonly entreRiosId: string;
    readonly uruguayId: string;
    readonly now: Date;
}): Promise<{ readonly city: number; readonly descendants: number }> {
    const skipped = { city: 0, descendants: 0 };
    const department = await readHierarchy({
        ctx,
        id: destinationIdFor(reassignment.departmentSeedKey)
    });
    if (!department || department.deletedAt || department.parentDestinationId !== entreRiosId) {
        return skipped;
    }
    const city = await readHierarchy({ ctx, id: destinationIdFor(reassignment.citySeedKey) });
    if (!city || city.parentDestinationId !== uruguayId) return skipped;

    const next = childHierarchy({ parent: department, slug: city.slug });
    const audit = { updatedAt: now, updatedById: ctx.actor.id };
    const moved = await ctx.db
        .update(destinations)
        .set({ parentDestinationId: department.id, ...next, ...audit })
        .where(
            and(
                eq(destinations.id, city.id),
                eq(destinations.parentDestinationId, uruguayId),
                eq(destinations.path, city.path)
            )
        )
        .returning({ id: destinations.id });
    if (moved.length === 0) return skipped;

    // Descendant rows carry the city's path and its pathIds chain as a prefix.
    const oldPathPrefix = `${city.path}/`;
    const newPathPrefix = `${next.path}/`;
    const oldIdsPrefix = computeHierarchyPathIds({
        parentPathIds: city.pathIds,
        parentId: city.id
    });
    const newIdsPrefix = computeHierarchyPathIds({
        parentPathIds: next.pathIds,
        parentId: city.id
    });
    const descendants = await ctx.db
        .update(destinations)
        .set({
            path: sql`${newPathPrefix} || substr(${destinations.path}, ${oldPathPrefix.length + 1}::int)`,
            pathIds: sql`${newIdsPrefix} || substr(${destinations.pathIds}, ${oldIdsPrefix.length + 1}::int)`,
            ...audit
        })
        .where(sql`starts_with(${destinations.path}, ${oldPathPrefix})`)
        .returning({ id: destinations.id });
    return { city: 1, descendants: descendants.length };
}

/** Rewrites the Uruguay node and its seeded FAQs while they still hold the seeded text. */
async function rewriteUruguay({
    ctx,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly now: Date;
}): Promise<{ readonly rewritten: number; readonly faqsWritten: number }> {
    const { uruguay } = departmentsPayload;
    const id = destinationIdFor(uruguay.seedKey);
    const audit = { updatedAt: now, updatedById: ctx.actor.id };
    const updated = await ctx.db
        .update(destinations)
        .set({
            summary: uruguay.content.summary,
            description: uruguay.content.description,
            seo: uruguay.content.seo as unknown as InsertDestination['seo'],
            summaryI18n: null,
            descriptionI18n: null,
            ...audit
        })
        .where(
            and(
                eq(destinations.id, id),
                inArray(destinations.summary, [...uruguay.previousSummaries])
            )
        )
        .returning({ id: destinations.id });
    if (updated.length === 0) return { rewritten: 0, faqsWritten: 0 };

    let faqsWritten = 0;
    for (const [index, faq] of uruguay.content.faqs.entries()) {
        const previous = uruguay.previousFaqs[index];
        if (!previous) continue;
        const rows = await ctx.db
            .update(destinationFaqs)
            .set({
                question: faq.question,
                answer: faq.answer,
                category: faq.category,
                ...audit
            })
            .where(
                and(
                    eq(destinationFaqs.id, destinationFaqIdFor(uruguay.seedKey, index)),
                    eq(destinationFaqs.question, previous.question),
                    eq(destinationFaqs.answer, previous.answer),
                    isNull(destinationFaqs.questionI18n),
                    isNull(destinationFaqs.answerI18n)
                )
            )
            .returning({ id: destinationFaqs.id });
        faqsWritten += rows.length;
    }
    faqsWritten += await insertFaqs({
        ctx,
        seedKey: uruguay.seedKey,
        destinationId: id,
        faqs: uruguay.content.faqs,
        fromIndex: uruguay.previousFaqs.length,
        now
    });
    return { rewritten: 1, faqsWritten };
}

/**
 * Creates the 9 missing Entre Ríos departments, moves 19 cities under them and
 * rewrites the Uruguay department, skipping anything an editor already changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns What was created, moved and rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();
    const entreRios = await readHierarchy({ ctx, id: destinationIdFor(ENTRE_RIOS_SEED_KEY) });
    // A database that never received the destination tree has nothing to fix.
    if (!entreRios || entreRios.deletedAt) {
        return {
            summary: 'Entre Ríos destination not found; nothing to do',
            counts: {
                departmentsCreated: 0,
                faqsCreated: 0,
                citiesMoved: 0,
                descendantsMoved: 0,
                uruguayRewritten: 0,
                uruguayFaqsWritten: 0
            }
        };
    }

    const { departmentsCreated, faqsCreated } = await createDepartments({ ctx, entreRios, now });

    const uruguayId = destinationIdFor(departmentsPayload.uruguay.seedKey);
    let citiesMoved = 0;
    let descendantsMoved = 0;
    for (const reassignment of departmentsPayload.reassignments) {
        const moved = await moveCity({
            ctx,
            reassignment,
            entreRiosId: entreRios.id,
            uruguayId,
            now
        });
        citiesMoved += moved.city;
        descendantsMoved += moved.descendants;
    }

    const { rewritten, faqsWritten } = await rewriteUruguay({ ctx, now });

    return {
        summary: `Created ${departmentsCreated}/${departmentsPayload.departments.length} departments (${faqsCreated} FAQs), moved ${citiesMoved}/${departmentsPayload.reassignments.length} cities (${descendantsMoved} descendants), rewrote Departamento Uruguay: ${rewritten} (${faqsWritten} FAQs)`,
        counts: {
            departmentsCreated,
            faqsCreated,
            citiesMoved,
            descendantsMoved,
            uruguayRewritten: rewritten,
            uruguayFaqsWritten: faqsWritten
        }
    };
}
