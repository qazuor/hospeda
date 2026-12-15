/**
 * @fileoverview
 * Data migration: 0217-hos-2181-chat-voseo-subjunctive
 *
 * HOS-2181: the experience chat answered with the tuteo present subjunctive
 * ("consultes") instead of voseo. `LISTING_CHAT_VOSEO_RULE` now describes the
 * voseo subjunctive with positive examples and quotes no forbidden form. The
 * rule is shared, so the `rules` column of the three listing-chat features
 * (`chat`, `chat_venue`, `chat_experience`) changes; this migration carries it
 * into `ai_prompt_versions` rows that already exist (HOS-25 dual-write rule;
 * `DEFAULT_RULES` in `@repo/ai-core` is the baseline for fresh databases).
 *
 * Only the `rules` column changes; `content` does not.
 *
 * ## How the update is scoped
 *
 * One UPDATE per feature, each rewriting `rules` only when it still holds the
 * EXACT string `0169-hos-2113-chat-rules-no-quoted-spanish` wrote (also what
 * `0170-hos-2183-chat-venue-experience-prompt-rows` inserted for venue and
 * experience). An operator-reworded row is left alone; a second run matches
 * nothing and reports zero.
 *
 * ## Both sides are frozen: nothing is imported from `@repo/ai-core`
 *
 * The colocated `.data.json` holds `before` (byte-copied from 0169's frozen
 * `after`) and `after` (`DEFAULT_RULES` evaluated from source). Importing it
 * live is the trap `0100` documents: a stale build would hand this migration
 * the old strings.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiPromptVersions, and, eq } from '@repo/db';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Runner metadata: a required, non-destructive update of the chat `rules` column. */
export const meta = {
    name: '0217-hos-2181-chat-voseo-subjunctive',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Colocated snapshot of the three chat features' rules on both sides of HOS-2181. */
const DATA_PATH = path.resolve(__dirname, '0217-hos-2181-chat-voseo-subjunctive.data.json');

/** The chat features this migration touches, in update order. */
export const CHAT_FEATURES = ['chat', 'chat_venue', 'chat_experience'] as const;

/** One of {@link CHAT_FEATURES}. */
type ChatFeature = (typeof CHAT_FEATURES)[number];

/** One side of the frozen snapshot: each chat feature's `rules`. */
interface RulesSnapshot {
    readonly rules: Readonly<Record<ChatFeature, string>>;
}

/** Shape of the colocated frozen payload. */
interface FrozenBaseline {
    readonly before: RulesSnapshot;
    readonly after: RulesSnapshot;
}

/**
 * Rewrites each chat feature's `rules` from the exact string the previous migration wrote to the
 * HOS-2181 one, only on rows that still hold that exact string.
 *
 * @param ctx - Seed migration context (only `ctx.db` is used).
 * @returns Summary and per-feature counts of updated rows.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const raw = await readFile(DATA_PATH, 'utf-8');
    const { before, after } = JSON.parse(raw) as FrozenBaseline;

    const counts: Record<string, number> = {};
    let total = 0;

    for (const feature of CHAT_FEATURES) {
        const oldRules = before.rules[feature];
        const newRules = after.rules[feature];
        counts[feature] = 0;
        if (oldRules === newRules) continue;

        const rows = await ctx.db
            .update(aiPromptVersions)
            .set({ rules: newRules })
            .where(and(eq(aiPromptVersions.feature, feature), eq(aiPromptVersions.rules, oldRules)))
            .returning({ id: aiPromptVersions.id });
        counts[feature] = rows.length;
        total += rows.length;
    }

    return {
        summary:
            total === 0
                ? 'The chat rules already carry the HOS-2181 clause, or were operator-edited — no change.'
                : `Applied the HOS-2181 voseo-subjunctive rule to ${total} chat rules column(s).`,
        counts
    };
}
