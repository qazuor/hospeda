/**
 * SQL reading helpers of the catalog-SQL guard (G18, `check-catalog-sql.ts`):
 * statement splitting, `VALUES` tuples, literals and the foldable `UPDATE`
 * shapes. Split out of the guard to keep it under the size limit; the guard
 * re-exports the public names, so callers and tests are unchanged.
 */

import type { CatalogLoad, SqlValue } from './generate-catalog-sql.js';

/**
 * Splits SQL text into statements on `;`, dropping `--` comments and keeping
 * string literals intact.
 *
 * @param input - Split input.
 * @param input.sql - The SQL text.
 * @returns The statements, trimmed, without the trailing `;`.
 */
export function splitStatements({ sql }: { readonly sql: string }): readonly string[] {
    const statements: string[] = [];
    let current = '';
    let i = 0;
    while (i < sql.length) {
        const ch = sql[i] as string;
        if (ch === '-' && sql[i + 1] === '-') {
            const end = sql.indexOf('\n', i);
            i = end === -1 ? sql.length : end;
            continue;
        }
        if (ch === "'") {
            let j = i + 1;
            while (j < sql.length) {
                if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
                else if (sql[j] === "'") break;
                else j += 1;
            }
            current += sql.slice(i, j + 1);
            i = j + 1;
            continue;
        }
        if (ch === ';') {
            if (current.trim()) statements.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
        i += 1;
    }
    if (current.trim()) statements.push(current.trim());
    return statements;
}

/**
 * Parses the `VALUES` list of an `INSERT`: parenthesised tuples of string,
 * safe-integer, boolean and `NULL` literals.
 *
 * @param input - Parse input.
 * @param input.text - Everything after the `VALUES` keyword.
 * @returns The tuples, or an error naming the first token it could not read.
 */
export function parseValues({ text }: { readonly text: string }): {
    readonly tuples: readonly (readonly SqlValue[])[];
    readonly error?: string;
} {
    const tuples: SqlValue[][] = [];
    let i = 0;
    const skipSpace = () => {
        while (i < text.length && /\s/.test(text[i] as string)) i += 1;
    };
    while (true) {
        skipSpace();
        if (text[i] !== '(') return { tuples, error: `expected "(" at "${text.slice(i, i + 20)}"` };
        i += 1;
        const tuple: SqlValue[] = [];
        while (true) {
            skipSpace();
            if (text[i] === "'") {
                let value = '';
                i += 1;
                while (i < text.length) {
                    if (text[i] === "'" && text[i + 1] === "'") {
                        value += "'";
                        i += 2;
                    } else if (text[i] === "'") break;
                    else {
                        value += text[i];
                        i += 1;
                    }
                }
                i += 1;
                tuple.push(value);
            } else if (/^NULL\b/i.test(text.slice(i))) {
                tuple.push(null);
                i += 4;
            } else if (/^(TRUE|FALSE)\b/i.test(text.slice(i))) {
                const match = /^(TRUE|FALSE)\b/i.exec(text.slice(i)) as RegExpExecArray;
                tuple.push(match[1]?.toUpperCase() === 'TRUE');
                i += match[0].length;
            } else if (/^-?(?:0|[1-9]\d*)\b/.test(text.slice(i))) {
                const match = /^-?(?:0|[1-9]\d*)\b/.exec(text.slice(i)) as RegExpExecArray;
                const value = Number(match[0]);
                if (!Number.isSafeInteger(value)) {
                    return { tuples, error: `unsafe integer at "${text.slice(i, i + 20)}"` };
                }
                tuple.push(value);
                i += match[0].length;
            } else {
                return { tuples, error: `unsupported value at "${text.slice(i, i + 20)}"` };
            }
            skipSpace();
            if (text[i] === ',') {
                i += 1;
                continue;
            }
            if (text[i] === ')') {
                i += 1;
                break;
            }
            return { tuples, error: `expected "," or ")" at "${text.slice(i, i + 20)}"` };
        }
        tuples.push(tuple);
        skipSpace();
        if (i >= text.length) return { tuples };
        if (text[i] !== ',')
            return { tuples, error: `unexpected "${text.slice(i, i + 20)}" after a row` };
        i += 1;
    }
}

export function escapeRegExp({ text }: { readonly text: string }): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether the statement is an `UPDATE <table> SET ...` that assigns only columns the load does NOT
 * compare. Such a write cannot change the compared row set (HOS-2196: `plan_version.payment_methods`
 * is not part of the production catalog load), so the fold may skip it instead of failing closed.
 * Any assignment to a compared column, or a shape it cannot read, returns false.
 */
export function updatesOnlyUncomparedColumns({
    statement,
    table,
    load
}: {
    readonly statement: string;
    readonly table: string;
    readonly load: CatalogLoad;
}): boolean {
    const match = new RegExp(
        `^UPDATE\\s+(?:ONLY\\s+)?(?:"?public"?\\.)?"?${escapeRegExp({ text: table })}"?\\s+SET\\s+([\\s\\S]+?)(?:\\s+WHERE\\b[\\s\\S]*)?$`,
        'i'
    ).exec(statement);
    if (!match) return false;
    const flat = (match[1] as string).replace(/\[[^\]]*\]|\([^)]*\)|'[^']*'/g, '');
    const assigned = [...flat.matchAll(/(?:^|,)\s*"?(\w+)"?\s*=/g)].map((m) => m[1] as string);
    if (assigned.length === 0) return false;
    return assigned.every((column) => !load.columns.includes(column));
}

/** One parsed foldable UPDATE: literal assignments plus a single-equality WHERE. */
export interface FoldableUpdate {
    readonly assignments: Readonly<Record<string, SqlValue>>;
    readonly whereColumn: string;
    readonly whereValue: SqlValue;
}

const LITERAL = String.raw`'(?:[^']|'')*'|NULL|TRUE|FALSE|-?(?:0|[1-9]\d*)`;

function parseLiteral({ text }: { readonly text: string }): SqlValue {
    if (text.startsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
    if (/^NULL$/i.test(text)) return null;
    if (/^(TRUE|FALSE)$/i.test(text)) return text.toUpperCase() === 'TRUE';
    return Number(text);
}

/**
 * Parses the ONE `UPDATE` shape G18 can fold into the row set (HOS-2783):
 * `UPDATE "<table>" SET "<col>" = <literal>[, ...] WHERE "<col>" = <literal>`.
 *
 * @param input - Parse input.
 * @param input.statement - One SQL statement, without the trailing `;`.
 * @param input.table - The load's table.
 * @param input.load - The load; the WHERE column must be one it compares.
 * @returns The parsed update, or `undefined` for any other shape (compound or
 *   missing WHERE, non-literal values, unknown WHERE column).
 */
export function parseFoldableUpdate({
    statement,
    table,
    load
}: {
    readonly statement: string;
    readonly table: string;
    readonly load: CatalogLoad;
}): FoldableUpdate | undefined {
    const assignment = String.raw`"?(\w+)"?\s*=\s*(${LITERAL})`;
    const match = new RegExp(
        String.raw`^UPDATE\s+(?:"?public"?\.)?"?${escapeRegExp({ text: table })}"?\s+SET\s+((?:${assignment})(?:\s*,\s*${assignment})*)\s+WHERE\s+"?(\w+)"?\s*=\s*(${LITERAL})$`,
        'i'
    ).exec(statement.trim());
    if (!match) return undefined;
    const whereColumn = match[match.length - 2] as string;
    if (!load.columns.includes(whereColumn)) return undefined;
    const assignments: Record<string, SqlValue> = {};
    for (const part of (match[1] as string).matchAll(new RegExp(assignment, 'gi'))) {
        assignments[part[1] as string] = parseLiteral({ text: part[2] as string });
    }
    return {
        assignments,
        whereColumn,
        whereValue: parseLiteral({ text: match[match.length - 1] as string })
    };
}
