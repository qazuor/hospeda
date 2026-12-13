/** HOS-1689: catalog coverage and unbound rows for the administrative-action route-permission guard. */

import { ADMINISTRATIVE_ACTIONS } from '@repo/verticals';
import { expect, it } from 'vitest';
import {
    BOUND_ACTIONS,
    bindingsOf,
    KNOWN_MISALIGNED,
    ROUTE_BINDINGS,
    UNBOUND_ROWS
} from './administrative-action-route-permissions.guard.fixtures';

it('a. covers exactly the 26 catalog actions, in order', () => {
    expect(Object.keys(ROUTE_BINDINGS)).toEqual(ADMINISTRATIVE_ACTIONS);
    expect(Object.keys(ROUTE_BINDINGS)).toHaveLength(26);
});
it('b. checks exactly 83 bindings across 26 bound rows', () => {
    expect(BOUND_ACTIONS).toHaveLength(26);
    const total = BOUND_ACTIONS.reduce((count, action) => count + bindingsOf({ action }).length, 0);
    // The removed partners/admin/manual-payment stub had one binding; HOS-2406 added the ACC_14
    // remainder settlement, HOS-2516 the ACC_13 provider call retry and HOS-2966 the ACC_11 trial
    // reopen (T9). Recounting the fixture yields 83.
    expect(total).toBe(83);
});
it('e. every unbound row names a reason and is not silently known-misaligned', () => {
    // B12 (HOS-1612) bound ACC_17, the last unbound row: the catalog is now fully bound.
    // A row unbound again must carry a reason and fails this pin until it is recounted.
    expect(UNBOUND_ROWS).toEqual([]);
    for (const { action, reason } of UNBOUND_ROWS) {
        expect(reason.trim().length).toBeGreaterThan(0);
        expect(action in KNOWN_MISALIGNED).toBe(false);
    }
});
