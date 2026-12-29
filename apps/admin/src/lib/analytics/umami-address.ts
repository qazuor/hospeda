/**
 * Cleans an admin address before Umami receives it.
 *
 * Any filter of a list can hold text a person typed: a name, an email, an id or a path. The
 * rule is closed by default, so a new filter never reaches Umami with its value until somebody
 * adds it here.
 *
 * @module lib/analytics/umami-address
 */

import { REDACTED_SEARCH_VALUE } from '@repo/utils';

/** Parameters whose value comes from a control of the page, never from a text field. */
const OPEN_PARAMS: ReadonlySet<string> = new Set([
    'page',
    'pageSize',
    'sort',
    'status',
    'tab',
    'view'
]);

/**
 * Hides the value of every query parameter outside the open list. The name stays, so Umami
 * still tells which filters staff use. The fragment is dropped.
 *
 * @param input - `{ value }`, an absolute or relative address.
 * @returns The address without what a person could have typed.
 *
 * @example
 * ```ts
 * cleanUmamiAddress({ value: '/platform/ops/logs?path=ana%40example.test&page=2' });
 * // => '/platform/ops/logs?path=[oculto]&page=2'
 * ```
 */
export function cleanUmamiAddress({ value }: { readonly value: string }): string {
    const [address = ''] = value.split('#');
    const start = address.indexOf('?');
    if (start === -1) return address;
    const query = address
        .slice(start + 1)
        .split('&')
        .map((pair) => {
            const [name = ''] = pair.split('=');
            // Without `=` the whole pair is a value nobody named.
            if (!pair.includes('=')) return pair === '' ? '' : REDACTED_SEARCH_VALUE;
            return OPEN_PARAMS.has(name) ? pair : `${name}=${REDACTED_SEARCH_VALUE}`;
        })
        .join('&');
    return `${address.slice(0, start)}?${query}`;
}
