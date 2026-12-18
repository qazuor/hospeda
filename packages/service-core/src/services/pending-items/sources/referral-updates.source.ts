import type { PendingSource } from '../pending-source';

/**
 * Counts the signed-in user's referrals (as referrer) that changed since they
 * last opened Mi cuenta > Referidos (HOS-3144). Informational: nothing is
 * waiting on the user, the item tells them there is news. A user who referred
 * nobody answers 0, so the source applies to everyone.
 *
 * @param input.countReferralUpdates - Reads the count (`countReferralUpdates` in production)
 */
export function createReferralUpdatesSource(input: {
    readonly countReferralUpdates: (input: {
        readonly userId: string;
    }) => Promise<{ readonly count: number }>;
}): PendingSource {
    return {
        kind: 'referral_updates',
        severity: 'info',
        href: '/mi-cuenta/referidos',
        appliesTo: () => true,
        count: async ({ actor }) => ({
            count: (await input.countReferralUpdates({ userId: actor.id })).count
        })
    };
}
