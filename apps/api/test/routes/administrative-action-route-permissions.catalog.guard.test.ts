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

it('a. covers exactly the 27 catalog actions, in order', () => {
    expect(Object.keys(ROUTE_BINDINGS)).toEqual(ADMINISTRATIVE_ACTIONS);
    expect(Object.keys(ROUTE_BINDINGS)).toHaveLength(27);
});
it('b. checks exactly 89 bindings across 27 bound rows', () => {
    expect(BOUND_ACTIONS).toHaveLength(27);
    const total = BOUND_ACTIONS.reduce((count, action) => count + bindingsOf({ action }).length, 0);
    // The removed partners/admin/manual-payment stub had one binding; HOS-2406 added the ACC_14
    // remainder settlement, HOS-2516 the ACC_13 provider call retry and HOS-2966 the ACC_11 trial
    // reopen (T9). HOS-2211 added the four private plan routes of ACC_28.
    // HOS-3463 adds the list and detail reads of ACC_28; the inventory enumerates 89 bindings.
    expect(total).toBe(89);
});
it('e. every unbound row names a reason and is not silently known-misaligned', () => {
    expect(UNBOUND_ROWS).toEqual([]);
    for (const { action, reason } of UNBOUND_ROWS) {
        expect(reason.trim().length).toBeGreaterThan(0);
        expect(action in KNOWN_MISALIGNED).toBe(false);
    }
});
