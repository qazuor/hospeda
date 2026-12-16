/**
 * @fileoverview
 * Data migration: 0221-hos-3123-listing-search-prompts
 *
 * Inserts the original HOS-3049 extraction prompts for already-seeded DBs.
 * As in 0170, any existing history (even soft-deleted) is left intact.
 */
import { readFile } from 'node:fs/promises';
import { aiPromptVersions, eq } from '@repo/db';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required data migration; fresh DBs get the same rows via aiPrompts.seed.ts. */
export const meta = {
    name: '0221-hos-3123-listing-search-prompts',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

const FEATURES = ['search_venue', 'search_experience'] as const;
type FrozenPrompts = Record<(typeof FEATURES)[number], { content: string; rules: string }>;

/** Seeds an active v1 only for prompt identities without any version history. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const dataPath = new URL('./0221-hos-3123-listing-search-prompts.data.json', import.meta.url);
    const prompts = JSON.parse(await readFile(dataPath, 'utf8')) as FrozenPrompts;
    const counts = { search_venue: 0, search_experience: 0 };

    for (const feature of FEATURES) {
        const [existing] = await ctx.db
            .select({ id: aiPromptVersions.id })
            .from(aiPromptVersions)
            .where(eq(aiPromptVersions.feature, feature))
            .limit(1);
        if (existing) continue;

        await ctx.db.insert(aiPromptVersions).values({
            feature,
            version: 1,
            ...prompts[feature],
            isActive: true,
            createdBy: ctx.actor.id
        });
        counts[feature] = 1;
    }

    const inserted = counts.search_venue + counts.search_experience;
    return { summary: `Inserted ${inserted} missing listing search prompt row(s).`, counts };
}
