import type { DrizzleClient, SelectReferral } from '@repo/db';
import { referrals } from '@repo/db';
import type { SQL } from 'drizzle-orm';

/**
 * Locks one referral `FOR UPDATE` in the caller's transaction (HOS-3057).
 *
 * @param input.tx - The caller's transaction
 * @param input.where - Which referral to lock
 * @returns The locked referral, or `null`
 */
export async function lockReferral(input: {
    readonly tx: DrizzleClient;
    readonly where: SQL | undefined;
}): Promise<{ readonly referral: SelectReferral | null }> {
    const [referral] = await input.tx
        .select()
        .from(referrals)
        .where(input.where)
        .limit(1)
        .for('update');
    return { referral: referral ?? null };
}
