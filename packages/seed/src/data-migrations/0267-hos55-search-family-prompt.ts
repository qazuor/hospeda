/**
 * @fileoverview
 * Data migration: 0267-hos55-search-family-prompt
 *
 * HOS-55 (U6.4b): adds the `family` field to the `search` prompt rows already
 * seeded in `ai_prompt_versions`, so the AI search understands complexes and
 * hotels. Only `content` changes; the rules stay as 0179 left them.
 *
 * Fresh databases get the same text from `DEFAULT_PROMPTS.search` in
 * `@repo/ai-core` through `aiPrompts.seed.ts`, which only writes when there is no
 * row. An active row wins over that default at runtime, hence this migration.
 *
 * A row is rewritten only when it still holds, EXACTLY, the text 0179 left. No
 * migration between 0179 and this one touches the `search` prompt, and 0179 runs
 * first and brings the two older known texts up to that one. A row an operator
 * reworded is kept and reported. The search still works with it: the request
 * itself explains `family`. A second run matches nothing and writes nothing.
 *
 * Both texts in the `.data.json` come from EXECUTING the default-prompts source
 * before and after the change. Nothing is imported from `@repo/ai-core`, whose
 * build could be stale and hand this migration the old text.
 */
import { readFile } from 'node:fs/promises';
import { aiPromptVersions, and, eq, notInArray } from '@repo/db';
import { logger } from '../utils/logger.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0267-hos55-search-family-prompt',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** The only feature this migration touches. */
export const FEATURE = 'search' as const;

/** Shape of the colocated frozen payload. */
interface FrozenPrompt {
    readonly before: { readonly content: string };
    readonly after: { readonly content: string };
}

/**
 * Rewrites the `search` prompt rows nobody edited and reports the active ones
 * somebody did.
 *
 * @param ctx - Seed migration context (only `ctx.db` is used).
 * @returns Summary plus the `updated` and `operatorEdited` counts.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const dataPath = new URL('./0267-hos55-search-family-prompt.data.json', import.meta.url);
    const { before, after } = JSON.parse(await readFile(dataPath, 'utf-8')) as FrozenPrompt;

    const updatedRows = await ctx.db
        .update(aiPromptVersions)
        .set({ content: after.content })
        .where(
            and(eq(aiPromptVersions.feature, FEATURE), eq(aiPromptVersions.content, before.content))
        )
        .returning({ id: aiPromptVersions.id });

    const editedRows = await ctx.db
        .select({ version: aiPromptVersions.version })
        .from(aiPromptVersions)
        .where(
            and(
                eq(aiPromptVersions.feature, FEATURE),
                eq(aiPromptVersions.isActive, true),
                notInArray(aiPromptVersions.content, [before.content, after.content])
            )
        );

    if (editedRows.length > 0) {
        logger.warn(
            `HOS-55: kept ${editedRows.length} operator-edited search prompt row(s) (version ${editedRows.map(({ version }) => version).join(', ')}); they do not name the family field.`
        );
    }

    const updated = updatedRows.length;
    return {
        summary:
            updated === 0
                ? 'The search prompt already names the family field, or was operator-edited: no change.'
                : `HOS-55: added the family field to ${updated} search prompt row(s).`,
        counts: { updated, operatorEdited: editedRows.length }
    };
}
