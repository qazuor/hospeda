/**
 * Fixture for `contract.test.ts` (HOS-2807 T-6.4): the module removes rows but
 * does not declare `destructive: true`, so production would run it without the
 * explicit opt-in.
 */
import { sql } from 'drizzle-orm';

export const meta = {
    name: '0003-undeclared-delete',
    group: 'required'
} as const;

/** Never called: the contract reads the source, it does not run it. */
export async function up(ctx: {
    readonly db: { readonly execute: (query: unknown) => Promise<unknown> };
}): Promise<{ readonly summary: string }> {
    await ctx.db.execute(sql`DELETE FROM amenities WHERE slug = 'retired'`);
    return { summary: 'deleted' };
}
