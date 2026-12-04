import type { Actor, ServiceOutput } from '../../../types';
import type { PendingSource } from '../pending-source';

/** What the benefit-usages source needs from the host-trade usage service. */
export interface PendingBenefitUsagesPort {
    countPendingForHost(actor: Actor): Promise<ServiceOutput<{ count: number }>>;
}

/**
 * Host-trade benefit usages declared about the actor that await their
 * confirmation. Same rule as `GET /protected/host-trades/usages/pending-count`:
 * a session is enough, because the rows are already scoped to the actor.
 *
 * @param input.usages - Port over `HostTradeUsageService.countPendingForHost`.
 */
export function createBenefitUsagesToConfirmSource(input: {
    readonly usages: PendingBenefitUsagesPort;
}): PendingSource {
    return {
        kind: 'benefit_usages_to_confirm',
        href: '/mi-cuenta/usos-de-beneficio',
        severity: 'warning',
        appliesTo: ({ actor }) => Boolean(actor.id),
        count: async ({ actor }) => {
            const result = await input.usages.countPendingForHost(actor);
            if (result.error) throw new Error(result.error.message);
            return { count: result.data?.count ?? 0 };
        }
    };
}
