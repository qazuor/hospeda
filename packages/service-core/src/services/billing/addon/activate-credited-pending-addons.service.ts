import type { Clock } from '@repo/billing-verticals-contract';
import { findCreditedPendingAuthorizations } from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import { activatePending } from '../subscription/activate-pending-funnel.js';
import { providerNextChargeDate } from '../subscription/provider-next-charge-date.js';

const logger = createLogger('activate-credited-pending-addons');

/** Ports of {@link activateCreditedPendingAddons}: a provider read plus the notice path's own. */
export type ActivateCreditedPendingAddonsPorts = Parameters<typeof activatePending>[1] & {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
};

/** What one recovery pass over the paid, still pending addons did. */
export interface ActivateCreditedPendingAddonsSummary {
    /** Paid pending addons examined. */
    readonly candidates: number;
    readonly activated: number;
    /** Left untouched: the provider does not report the authorization as active. */
    readonly notActive: number;
    /** Left untouched: another path resolved the addon between the read and the write. */
    readonly skipped: number;
    readonly failed: number;
}

/**
 * HOS-4526: the `payment` notice credits a recurring addon but does not activate it; the
 * `subscription_preapproval` notice does. When that one never arrives, a paid addon stayed
 * pending until its 72-hour window expired. This pass activates it, as
 * `activateCreditedPendingAuthorizations` does for plans (HOS-1740).
 *
 * Only an addon with a locally SUCCEEDED payment is read from the provider, and only an
 * authorization the provider reports as active is applied, through the same activation the
 * notice runs (A2, with its coverage notice). It never abandons, cancels or charges: anything
 * else is left to the notice or to the expiry of the window (A3).
 *
 * @param limit - Most addons examined, oldest first
 * @param ports - Provider, clock and the activation ports of the notice path
 * @returns The totals of the pass
 */
export async function activateCreditedPendingAddons(
    limit: number,
    ports: ActivateCreditedPendingAddonsPorts
): Promise<ActivateCreditedPendingAddonsSummary> {
    const rows = await findCreditedPendingAuthorizations({
        now: ports.clock.now(),
        limit,
        subscriptionClass: 'COMPLEMENTO'
    });
    let activated = 0;
    let notActive = 0;
    let skipped = 0;
    let failed = 0;
    for (const { subscription, providerLink } of rows) {
        try {
            if (!providerLink) {
                skipped++;
                continue;
            }
            const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
            actStartInstant({ act });
            const read = await ports.provider.readAuthorization({
                authorizationId: providerLink.providerId
            });
            const { snapshot } = assertFreshForAct({ read, act });
            if (snapshot.status !== 'active') {
                notActive++;
                continue;
            }
            const changed = await activatePending(
                {
                    subscriptionId: subscription.id,
                    now: ports.clock.now(),
                    nextChargeAt: providerNextChargeDate({ nextChargeAt: snapshot.nextChargeAt })
                        .nextChargeAt
                },
                ports
            );
            if (changed.activated) activated++;
            else skipped++;
        } catch (error) {
            failed++;
            logger.error(
                error,
                `Paid pending addon could not be recovered (subscription: ${subscription.id})`,
                { capture: true }
            );
        }
    }
    return { candidates: rows.length, activated, notActive, skipped, failed };
}
