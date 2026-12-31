import { randomUUID } from 'node:crypto';
import { VerticalEnum } from '@repo/schemas';
import { recalculateCoverage } from '../../../../../packages/verticals/src/publication/coverage-recalculation';
import { getListingAccessPorts } from '../listing-access/ports';
import { apiLogger } from '../logger';
import { getListingPublicationPorts } from './ports';
import { archiveOwnerUnitPhotoSurplus } from './unit-photo-surplus-step';

let unsubscribe: (() => void) | undefined;
const inFlightRecalculations = new Set<Promise<void>>();

/** Waits for all listing coverage recalculations, including ones started while draining. */
export async function drainListingCoverageRecalculations(): Promise<void> {
    while (inFlightRecalculations.size > 0) {
        await Promise.allSettled([...inFlightRecalculations]);
    }
}

/** Registers the process-wide billing notice consumer once; the returned closure tears it down. */
export function subscribeListingCoverageRecalculation(): () => void {
    if (unsubscribe) return () => unsubscribe?.();
    unsubscribe = getListingAccessPorts().billing.onCoverageChanged((event) => {
        if (
            event.vertical !== VerticalEnum.ACCOMMODATION &&
            event.vertical !== VerticalEnum.VENUE &&
            event.vertical !== VerticalEnum.EXPERIENCE
        )
            return;
        const recalculation = (async () => {
            try {
                await recalculateCoverage({
                    ...getListingPublicationPorts(),
                    userId: event.userId,
                    vertical:
                        event.vertical as import('../../../../../packages/verticals/src/publication/publication-types').PublicationVertical,
                    correlationId: randomUUID()
                });
            } catch (error) {
                apiLogger.error(
                    { error, userId: event.userId, vertical: event.vertical },
                    'Coverage change reconciliation failed'
                );
            }
            // HOS-55: a smaller plan may leave room for fewer photos per unit. Apart from the
            // recalculation, so neither failure hides the other; running it again is safe.
            if (event.vertical !== VerticalEnum.ACCOMMODATION) return;
            try {
                await archiveOwnerUnitPhotoSurplus({ userId: event.userId });
            } catch (error) {
                apiLogger.error(
                    { error, userId: event.userId },
                    'Unit photo surplus archiving failed'
                );
            }
        })();
        inFlightRecalculations.add(recalculation);
        void recalculation.finally(() => inFlightRecalculations.delete(recalculation));
    });
    return () => {
        unsubscribe?.();
        unsubscribe = undefined;
    };
}
