/**
 * @fileoverview
 * Data migration: 0235-hos-3150-destination-fact-fixes
 *
 * HOS-3150: a fact-check of the destination pages (HOS-3087 surfaced the old
 * destination FAQs in a "key questions" block and in the FAQPage JSON-LD) found
 * false or unverifiable claims in the curated destination copy: wrong distances,
 * a national festival attributed to the wrong city, a free entrance that is not
 * confirmed, unsourced figures and superlatives. The baseline fixtures under
 * `src/data/destination/` now carry the corrected text, and this migration brings
 * already-seeded databases to the same text.
 *
 * The frozen before/after pairs live in `data/0235-hos-3150-destination-faqs.json`
 * and `data/0235-hos-3150-destination-fields.json`, so later fixture edits never
 * change what this migration does.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing:
 * - A FAQ row (addressed by its deterministic id) is rewritten only while BOTH its
 *   question and answer still hold the seeded text, and only while it carries no
 *   `question_i18n`/`answer_i18n` (a translated row was curated by hand).
 * - A destination text field (summary, description, SEO title/description) is read
 *   once, every old fragment it still contains is replaced in memory, and the field
 *   is written once, only if something changed and only while it still holds the
 *   value that was read. Operator edits elsewhere in the same text survive. Summary
 *   and description are skipped when their i18n column is set.
 * - A row that needs no change is not written at all, so its audit columns
 *   (`updated_at`, `updated_by_id`) keep their values.
 */
import { destinationFaqs, destinations } from '@repo/db/schemas';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import faqPayload from './data/0235-hos-3150-destination-faqs.json';
import fieldPayload from './data/0235-hos-3150-destination-fields.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity: a non-destructive `required` text correction. */
export const meta = {
    name: '0235-hos-3150-destination-fact-fixes',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** A frozen text change: the seeded value and its corrected replacement. */
export interface TextChange {
    readonly from: string;
    readonly to: string;
}

/** One destination FAQ to rewrite, addressed by its parent fixture and position. */
export interface FaqFix {
    readonly seedKey: string;
    readonly index: number;
    readonly question: TextChange;
    readonly answer: TextChange;
}

/** Destination text fields this migration may patch. */
export type DestinationTextField = 'summary' | 'description' | 'seo.title' | 'seo.description';

/** One fragment replacement inside a destination text field. */
export interface DestinationFieldFix extends TextChange {
    readonly seedKey: string;
    readonly slug: string;
    readonly field: DestinationTextField;
}

/** Frozen FAQ rewrites (full old and new text). */
export const faqFixes = faqPayload as readonly FaqFix[];

/** Frozen fragment replacements in destination summary, description and SEO. */
export const destinationFieldFixes = fieldPayload as readonly DestinationFieldFix[];

/**
 * Replaces every old fragment still present in `value`.
 *
 * @param input - The current text and the fragment changes for that field.
 * @returns The patched text and how many fragments were found.
 */
export function applyFragmentFixes({
    value,
    fixes
}: {
    readonly value: string;
    readonly fixes: readonly TextChange[];
}): { readonly value: string; readonly applied: number } {
    let next = value;
    let applied = 0;
    for (const { from, to } of fixes) {
        if (!next.includes(from)) continue;
        next = next.split(from).join(to);
        applied += 1;
    }
    return { value: next, applied };
}

/** Groups the field fixes so each (destination, field) pair is read and written once. */
function groupFieldFixes(): ReadonlyMap<string, readonly DestinationFieldFix[]> {
    const groups = new Map<string, DestinationFieldFix[]>();
    for (const fix of destinationFieldFixes) {
        const key = `${fix.seedKey}|${fix.field}`;
        groups.set(key, [...(groups.get(key) ?? []), fix]);
    }
    return groups;
}

/** Row shape read for one destination. */
interface DestinationTextRow {
    readonly summary: string;
    readonly description: string;
    readonly summaryI18n: unknown;
    readonly descriptionI18n: unknown;
    readonly seo: Record<string, unknown> | null;
}

/**
 * Patches one destination field, writing only when a fragment was found.
 *
 * @param input - Context, destination id, field and its fixes.
 * @returns Fragments applied (0 when the row was skipped).
 */
async function patchField({
    ctx,
    id,
    field,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly id: string;
    readonly field: DestinationTextField;
    readonly fixes: readonly TextChange[];
    readonly now: Date;
}): Promise<number> {
    const [row] = (await ctx.db
        .select({
            summary: destinations.summary,
            description: destinations.description,
            summaryI18n: destinations.summaryI18n,
            descriptionI18n: destinations.descriptionI18n,
            seo: destinations.seo
        })
        .from(destinations)
        .where(eq(destinations.id, id))
        .limit(1)) as unknown as DestinationTextRow[];
    if (!row) return 0;

    const audit = { updatedAt: now, updatedById: ctx.actor.id };
    if (field === 'summary' || field === 'description') {
        const i18n = field === 'summary' ? row.summaryI18n : row.descriptionI18n;
        if (i18n !== null && i18n !== undefined) return 0;
        const { value, applied } = applyFragmentFixes({ value: row[field], fixes });
        if (applied === 0) return 0;
        const column = destinations[field];
        const i18nColumn =
            field === 'summary' ? destinations.summaryI18n : destinations.descriptionI18n;
        const written = await ctx.db
            .update(destinations)
            .set(
                field === 'summary'
                    ? { summary: value, ...audit }
                    : { description: value, ...audit }
            )
            .where(and(eq(destinations.id, id), eq(column, row[field]), isNull(i18nColumn)))
            .returning({ id: destinations.id });
        return written.length > 0 ? applied : 0;
    }

    const key = field === 'seo.title' ? 'title' : 'description';
    const current = row.seo?.[key];
    if (typeof current !== 'string') return 0;
    const { value, applied } = applyFragmentFixes({ value: current, fixes });
    if (applied === 0) return 0;
    const guard: SQL = sql`${destinations.seo} ->> ${key} = ${current}`;
    // Patch only this key on the jsonb the row holds at write time, so a concurrent
    // edit to another SEO key (title, keywords) is never reverted.
    const patched: SQL = sql`jsonb_set(${destinations.seo}, ${`{${key}}`}::text[], to_jsonb(${value}::text))`;
    const written = await ctx.db
        .update(destinations)
        .set({ seo: patched, ...audit })
        .where(and(eq(destinations.id, id), guard))
        .returning({ id: destinations.id });
    return written.length > 0 ? applied : 0;
}

/**
 * Rewrites the fact-checked destination FAQs and patches the same claims in the
 * destination summary, description and SEO text, skipping anything an operator changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many FAQ rows, fields and fragments were updated.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();
    let faqsUpdated = 0;
    for (const { seedKey, index, question, answer } of faqFixes) {
        const id = deterministicFixtureId({ seedKey: `destinationFaq:${seedKey}:${index}` });
        const rows = await ctx.db
            .update(destinationFaqs)
            .set({
                question: question.to,
                answer: answer.to,
                updatedAt: now,
                updatedById: ctx.actor.id
            })
            .where(
                and(
                    eq(destinationFaqs.id, id),
                    eq(destinationFaqs.question, question.from),
                    eq(destinationFaqs.answer, answer.from),
                    isNull(destinationFaqs.questionI18n),
                    isNull(destinationFaqs.answerI18n)
                )
            )
            .returning({ id: destinationFaqs.id });
        faqsUpdated += rows.length;
    }

    let fieldsUpdated = 0;
    let fragmentsUpdated = 0;
    for (const fixes of groupFieldFixes().values()) {
        const [first] = fixes;
        if (!first) continue;
        const applied = await patchField({
            ctx,
            id: deterministicFixtureId({ seedKey: `destination:${first.seedKey}` }),
            field: first.field,
            fixes,
            now
        });
        if (applied > 0) fieldsUpdated += 1;
        fragmentsUpdated += applied;
    }

    return {
        summary: `Corrected ${faqsUpdated}/${faqFixes.length} destination FAQs and ${fragmentsUpdated}/${destinationFieldFixes.length} destination text fragments in ${fieldsUpdated} fields`,
        counts: { faqsUpdated, fieldsUpdated, fragmentsUpdated }
    };
}
