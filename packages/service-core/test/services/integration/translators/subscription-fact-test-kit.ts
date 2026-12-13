/**
 * Shared fixtures of the `translateSubscriptionFact` unit suites (HOS-2780):
 * `translate-subscription-fact.test.ts` (created, LAPIDA, status_changed) and
 * `translate-subscription-fact-plan-changed.test.ts` (plan_changed and its direction).
 */
import { translateSubscriptionFact } from '../../../../src/services/integration';
import {
    type FakeBillingWorld,
    MONTHLY,
    OPTION_ID,
    PLAN_VERSION_ID,
    PRINCIPAL,
    PRO_MONTHLY,
    PRO_OPTION_ID,
    PRO_PLAN_VERSION_ID,
    SUBSCRIPTION_ID,
    USER_ID
} from './billing-test-kit';
import { fact, fakeReadPort } from './translator-test-kit';

/** The root of the subscription's chain. */
export const ROOT_ID = '9fd6e7f8-091a-4b2c-8d4e-f8091a2b3c4d';
/** The close instant S18 stored on the predecessor; deliberately not the capture instant (D-14). */
export const SUCCEEDED_AT = new Date('2026-11-30T08:15:42.123Z');

/** A subscription fact side: keys + watched columns, as the trigger copies them. */
export const ROW = {
    id: SUBSCRIPTION_ID,
    user_id: USER_ID,
    vertical: 'accommodation',
    class: 'PRINCIPAL',
    payment_method: 'CARD',
    succeeds_id: null,
    cancellation_reason: null,
    service_ends_at: null,
    status: 'ACTIVE',
    plan_version_id: PLAN_VERSION_ID,
    billing_option_id: OPTION_ID,
    succeeded_by_id: null,
    succeeded_at: null,
    created_at: '2026-11-20T12:00:00.000+00:00'
};

/** The default billing world: one principal, two monthly options, one chain. */
export const WORLD: FakeBillingWorld = {
    subscriptions: { [SUBSCRIPTION_ID]: PRINCIPAL },
    options: { [OPTION_ID]: MONTHLY, [PRO_OPTION_ID]: PRO_MONTHLY },
    chains: { [SUBSCRIPTION_ID]: { rootId: ROOT_ID, memberIds: [ROOT_ID, SUBSCRIPTION_ID] } },
    directions: {
        [`${PLAN_VERSION_ID}>${PRO_PLAN_VERSION_ID}`]: 'upgrade',
        [`${PRO_PLAN_VERSION_ID}>${PLAN_VERSION_ID}`]: 'downgrade'
    }
};

/**
 * Translates one subscription fact against a fake read port.
 *
 * @param input - The fact fields, plus an optional billing world (default {@link WORLD})
 * @returns The drafts and the read port's recorded calls
 */
export async function translate(
    input: Parameters<typeof fact>[0] & { readonly world?: FakeBillingWorld }
) {
    const read = fakeReadPort({ billing: input.world ?? WORLD });
    const drafts = await translateSubscriptionFact({ fact: fact(input), read });
    return { drafts, calls: read.calls };
}
