/**
 * Cleans an admin address before Umami receives it.
 *
 * Any filter of a list can hold text a person typed: a name, an email, an id or a path. The
 * rule is closed by default, so a new filter never reaches Umami with its value until somebody
 * adds it here.
 *
 * @module lib/analytics/umami-address
 */

/**
 * Same text as `REDACTED_SEARCH_VALUE` of `@repo/utils`; a test compares them. It is not imported
 * because the tracker client loads this module, and that would load the whole package with it.
 */
const HIDDEN_VALUE = '[oculto]';

/**
 * Parameters written by a control of the page, with the shape of what it writes. A value of any
 * other shape came from an edited link, so it is hidden like the rest.
 */
const OPEN_PARAMS: ReadonlyMap<string, RegExp> = new Map([
    ['page', /^\d{1,6}$/],
    ['pageSize', /^\d{1,6}$/],
    ['sort', /^[A-Za-z][A-Za-z0-9_.]{0,39}(?::|%3A)(?:asc|desc)$/i],
    ['status', /^[A-Za-z_]{1,30}$/],
    ['view', /^(?:grid|table)$/]
]);

/**
 * Hides the value of every query parameter outside the open list. The name stays, so Umami
 * still tells which filters staff use. The fragment is dropped. The path is not changed.
 *
 * @param input - `{ value }`, an absolute or relative address.
 * @returns The address without what a person typed in its query.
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
            const [name = '', ...rest] = pair.split('=');
            // Without `=` the whole pair is a value nobody named.
            if (!pair.includes('=')) return pair === '' ? '' : HIDDEN_VALUE;
            return OPEN_PARAMS.get(name)?.test(rest.join('=')) ? pair : `${name}=${HIDDEN_VALUE}`;
        })
        .join('&');
    return `${address.slice(0, start)}?${query}`;
}
