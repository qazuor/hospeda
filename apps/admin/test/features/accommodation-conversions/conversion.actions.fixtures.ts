/** Conversions in each state, and what the API answers about them (HOS-55, U13.15). */
import { conversion, proposal, SECOND, THIRD } from './conversion.fixtures';
import { network, ok, preview } from './conversion.harness';

export const PREPARED = '2026-12-21T09:00:00.000Z';

/** A conversion with a saved plan, in `status`. */
export const saved = (status = 'PREPARED', overrides: object = {}) =>
    conversion({
        status,
        preparedAt: PREPARED,
        planHash: 'hash-1',
        plan: proposal(),
        ...overrides
    });

/** What the routes answer after a move: neither the plan nor the listings. */
export const moved = (status: string) => {
    const {
        listings: _listings,
        proposal: _proposal,
        plan: _plan,
        result: _result,
        ...answer
    } = saved(status);
    return ok(answer);
};

/** A preview of the merge of the two other cabins into the first one. */
export const merge = (overrides: object = {}) =>
    preview({
        lost: {
            listings: [
                { id: SECOND, name: 'Cabaña Timbó', slug: 'cabin-2' },
                { id: THIRD, name: 'Cabaña Sauce', slug: 'cabin-3' }
            ],
            items: ['TEXTS'],
            featureIds: [],
            amenityIds: []
        },
        ...overrides
    });

/** A paid add-on on a listing that would disappear. */
export const paidAddon = {
    code: 'PAID_ADDON',
    listingIds: [SECOND],
    details: { reason: 'PAID_ADDON', listingIds: [SECOND] }
};

/** Leaves the network answering a conversion in `status`, with its preview. */
export function prepare(status: string, answer: object = merge()) {
    network.details = [saved(status)];
    network.preview = () => ok(answer);
}
