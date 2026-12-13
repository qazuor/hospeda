import type { KeyRow, LimitKeyRow } from '../../src/catalog/key-row.js';

/**
 * HOS-2783 AC-2: a limit row MUST declare its counting window. This file is only
 * typechecked (`tsc --noEmit` includes `test/**`): each `@ts-expect-error` turns
 * red if the guarded shape ever starts compiling.
 */
const declared: LimitKeyRow = [
    'max_accommodations',
    'vertical',
    'SUM',
    'UNPUBLISH',
    'COMMERCIAL',
    'calendar_month'
];
// @ts-expect-error a five-element limit row (no counting window) does not compile
const missingWindow: LimitKeyRow = [
    'max_accommodations',
    'vertical',
    'SUM',
    'UNPUBLISH',
    'COMMERCIAL'
];
const anchored = 'anchored_month' as const;
const unknownWindow: LimitKeyRow = [
    'max_accommodations',
    'vertical',
    'SUM',
    'UNPUBLISH',
    'COMMERCIAL',
    // @ts-expect-error a window outside the closed list does not compile
    anchored
];
const entitlement: KeyRow = ['publish_venue', 'vertical', 'MAX', 'UNPUBLISH', 'COMMERCIAL'];
void [declared, missingWindow, unknownWindow, entitlement];
