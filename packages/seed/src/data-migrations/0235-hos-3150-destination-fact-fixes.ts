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
 * The frozen before/after pairs live in
 * `data/0235-hos-3150-destination-fact-fixes.json`, so later fixture edits never
 * change what this migration does.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing:
 * - A FAQ row (addressed by its deterministic id) is rewritten only while BOTH its
 *   question and answer still hold the seeded text, and only while it carries no
 *   `question_i18n`/`answer_i18n` (a translated row was curated by hand).
 * - A destination text field is patched fragment by fragment with `replace()`, only
 *   while the field still contains the old fragment (and, for `summary` and
 *   `description`, while its i18n column is empty). Operator edits elsewhere in the
 *   same text survive.
 */
import { destinationFaqs, destinations } from '@repo/db/schemas';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import fixes from './data/0235-hos-3150-destination-fact-fixes.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0235-hos-3150-destination-fact-fixes',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** A frozen text change: the seeded value and its corrected replacement. */
interface TextChange {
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
export const faqFixes = fixes.faqs as readonly FaqFix[];

/** Frozen fragment replacements in destination summary, description and SEO. */
export const destinationFieldFixes = fixes.destinationFields as readonly DestinationFieldFix[];

/**
 * Builds the SET value and the "still holds the old fragment" predicate for one field.
 *
 * @param input - The field to patch and the fragment change.
 * @returns The column assignment and its guard.
 */
function buildFieldPatch({ field, from, to }: Pick<DestinationFieldFix, 'field' | 'from' | 'to'>): {
    readonly set: Partial<Record<'summary' | 'description' | 'seo', SQL>>;
    readonly guard: SQL | undefined;
} {
    if (field === 'summary') {
        return {
            set: { summary: sql`replace(${destinations.summary}, ${from}, ${to})` },
            guard: and(
                sql`strpos(${destinations.summary}, ${from}) > 0`,
                isNull(destinations.summaryI18n)
            )
        };
    }
    if (field === 'description') {
        return {
            set: { description: sql`replace(${destinations.description}, ${from}, ${to})` },
            guard: and(
                sql`strpos(${destinations.description}, ${from}) > 0`,
                isNull(destinations.descriptionI18n)
            )
        };
    }
    const key = field === 'seo.title' ? 'title' : 'description';
    return {
        set: {
            seo: sql`jsonb_set(${destinations.seo}, ${`{${key}}`}::text[], to_jsonb(replace(${destinations.seo} ->> ${key}, ${from}, ${to})))`
        },
        guard: sql`strpos(${destinations.seo} ->> ${key}, ${from}) > 0`
    };
}

/**
 * Rewrites the fact-checked destination FAQs and patches the same claims in the
 * destination summary, description and SEO text, skipping anything an operator changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many FAQ rows and field fragments were updated.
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

    let fragmentsUpdated = 0;
    for (const { seedKey, field, from, to } of destinationFieldFixes) {
        const id = deterministicFixtureId({ seedKey: `destination:${seedKey}` });
        const { set, guard } = buildFieldPatch({ field, from, to });
        const rows = await ctx.db
            .update(destinations)
            .set({ ...set, updatedAt: now, updatedById: ctx.actor.id })
            .where(and(eq(destinations.id, id), guard))
            .returning({ id: destinations.id });
        fragmentsUpdated += rows.length;
    }

    return {
        summary: `Corrected ${faqsUpdated}/${faqFixes.length} destination FAQs and ${fragmentsUpdated}/${destinationFieldFixes.length} destination text fragments`,
        counts: { faqsUpdated, fragmentsUpdated }
    };
}
