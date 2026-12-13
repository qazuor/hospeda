/** HOS-3025: the open refunds of a revoked successor hang from its predecessor's payment. */
import { describe, expect, it } from 'vitest';
import { readSubscriptionChainIds } from '../../../src/routes/billing-subscription/admin/read-subscription-chain';

const BASIC = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PRO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PREMIUM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** A port over an in-memory `successor -> predecessor` map. */
function portOver(map: Readonly<Record<string, string>>) {
    return async ({ subscriptionId }: { readonly subscriptionId: string }) =>
        map[subscriptionId] ?? null;
}

describe('readSubscriptionChainIds', () => {
    it('includes the predecessor that owns the payment of a revoked successor', async () => {
        const ids = await readSubscriptionChainIds({
            subscriptionId: PRO,
            readPredecessorId: portOver({ [PRO]: BASIC })
        });
        expect(ids).toEqual([PRO, BASIC]);
    });

    it('walks a multi-step chain from nearest to farthest', async () => {
        const ids = await readSubscriptionChainIds({
            subscriptionId: PREMIUM,
            readPredecessorId: portOver({ [PREMIUM]: PRO, [PRO]: BASIC })
        });
        expect(ids).toEqual([PREMIUM, PRO, BASIC]);
    });

    it('returns only the subscription when it has no predecessor', async () => {
        const ids = await readSubscriptionChainIds({
            subscriptionId: BASIC,
            readPredecessorId: portOver({})
        });
        expect(ids).toEqual([BASIC]);
    });

    it('stops on a corrupt cycle instead of looping', async () => {
        const ids = await readSubscriptionChainIds({
            subscriptionId: PRO,
            readPredecessorId: portOver({ [PRO]: BASIC, [BASIC]: PRO })
        });
        expect(ids).toEqual([PRO, BASIC]);
    });
});
