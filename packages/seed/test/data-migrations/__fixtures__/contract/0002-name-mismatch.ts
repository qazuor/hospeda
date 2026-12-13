/**
 * Fixture for `contract.test.ts` (HOS-2807 T-6.4): `meta.name` is not the
 * filename stem, so the ledger key would drift away from the file.
 */
export const meta = {
    name: '0002-renamed-without-the-file',
    group: 'required'
} as const;

/** Never called: the contract rejects the module on its `meta` alone. */
export async function up(): Promise<{ readonly summary: string }> {
    return { summary: 'name mismatch' };
}
