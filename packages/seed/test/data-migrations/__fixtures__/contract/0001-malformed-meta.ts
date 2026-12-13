/**
 * Fixture for `contract.test.ts` (HOS-2807 T-6.4): a `meta` with an unknown
 * group and a misspelt `destructive` flag. The runner would accept it (it only
 * checks that `name` and `group` are strings) and the production gate would
 * never see the flag, so the contract must reject it.
 */
export const meta = {
    name: '0001-malformed-meta',
    group: 'requird',
    destrucitve: true
};

/** Never called: the contract rejects the module on its `meta` alone. */
export async function up(): Promise<{ readonly summary: string }> {
    return { summary: 'malformed meta' };
}
