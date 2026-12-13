import { sql } from 'drizzle-orm';

/**
 * Renders a readonly tuple of SQL-safe literals as a quoted list (`'a', 'b'`).
 *
 * Only for compile-time catalogs (event types, scopes, statuses): the values are
 * interpolated raw into generated CHECK constraints, so a value containing a quote
 * is rejected instead of escaped.
 *
 * @param input - `{ values }`, the catalog tuple.
 * @returns The raw SQL fragment.
 */
export function integrationSqlList(input: { readonly values: readonly string[] }) {
    for (const value of input.values) {
        if (!/^[a-z0-9_.:-]+$/i.test(value)) {
            throw new Error(`integrationSqlList: unsafe catalog value "${value}"`);
        }
    }
    return sql.raw(input.values.map((value) => `'${value}'`).join(', '));
}
