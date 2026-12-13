/**
 * Fixture for `contract.test.ts` (HOS-2807 T-6.4): a module that satisfies
 * every rule, so the fixture suite proves the checker accepts a good module
 * and is not simply rejecting everything.
 */
export const meta = {
    name: '0006-compliant',
    group: 'required',
    destructive: false,
    requiresColumns: [{ table: 'venues', column: 'translation_meta' }]
} as const;

/** Reports an empty run. */
export async function up(): Promise<{ readonly summary: string }> {
    return { summary: 'nothing to do' };
}
