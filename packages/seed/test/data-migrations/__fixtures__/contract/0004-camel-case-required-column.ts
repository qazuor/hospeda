/**
 * Fixture for `contract.test.ts` (HOS-2807 T-6.4): `requiresColumns` names the
 * Drizzle property (`translationMeta`) instead of the physical column, which
 * `information_schema` never lists.
 */
export const meta = {
    name: '0004-camel-case-required-column',
    group: 'required',
    requiresColumns: [{ table: 'venues', column: 'translationMeta' }]
} as const;

/** Never called: the contract rejects the module on its `meta` alone. */
export async function up(): Promise<{ readonly summary: string }> {
    return { summary: 'camel case column' };
}
