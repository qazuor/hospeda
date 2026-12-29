/**
 * @file check-agreement-propagation-coverage.ts
 * @description GUARD (HOS-3594, AC-6.6, AC-6.8). A commercial agreement is one payer row
 * (`class = 'ACUERDO'`) and one child per vertical (`class = 'PRINCIPAL'`,
 * `payment_method = 'AGREEMENT'`). A child copies its payer's state, so (a) whoever writes a
 * payer's state must move its children, and (b) whoever selects by class must have decided what
 * it does with both kinds of row, because `class = 'PRINCIPAL'` alone also returns every child.
 *
 * ## What it proves
 *
 * Sites are found by what the code does to the `subscription` table, not by a function's name.
 *
 * - **Write**: `.update(subscriptions).set(…)` (or an upsert) that sets `status` or
 *   `serviceEndsAt`, a `.set()` whose keys cannot be read, an `update(subscriptions)` with no
 *   `.set()` in the same chain, and raw SQL `UPDATE [public.]subscription SET … status = …`.
 * - **Selector**: any use of the `subscriptions.class` column except as a selected field, also
 *   when it is destructured out of the table; a `class` inside `db.query.subscriptions.findMany()`
 *   or `findFirst()`; a JS comparison, `switch` or `.includes()` / `.has()` of a `class` against
 *   `'PRINCIPAL'`, and a lookup `rules[row.class]`; and raw SQL that compares `class`.
 *
 * The table is followed, inside a file, through import aliases, destructuring, copies, later
 * assignments, ternaries, object fields and drizzle's `alias()`, and across files through a
 * renaming re-export. A class value is followed inside its file through copies, destructuring and
 * a read by column name (`read({ row, column: 'class' })`), and, inside one outermost function,
 * through a renamed field (`select({ kind: subscriptions.class })`). Line breaks do not matter.
 *
 * Every site must be in `scripts/guards/agreement-propagation-inventory.json`, keyed by file and
 * enclosing function, with the exact number of sites. On top of that:
 *
 * - `PROPAGATES`: the writing function, or a function around it, calls
 *   `propagatePayerTransition` or a declared propagator. If it does not, EVERY caller of the
 *   writer in the tree must, or be listed with its reason in `callersWithoutPayer`.
 * - `REFUSES`: the entry says who turns the row away. With `refusesItself`, a person read that the
 *   writer does. With `callers`, the list is closed: a new caller fails, and so does one that lost
 *   the code written next to it. Any other writer but `PROPAGATES` may have `callers` too.
 * - `evidence`: that exact code is still in that function. Removing the condition a reason rests
 *   on fails the guard, and the refusal after it too when the entry quotes both. Every decision
 *   needs it, except `PROPAGATES`, `REALIGNS_CHILDREN`, `PER_USER_VERTICAL_READ` and the entries
 *   that name the phase they await.
 * - An entry, a caller or a propagator that no longer matches the tree fails.
 *
 * ## What it does NOT see
 *
 * - Whether the propagation runs on the same path as the write, or with the right transition:
 *   only that the function calls it. The integration tests of each act prove that.
 * - Whether a decision is right, or its evidence sufficient. A person decided that.
 * - A selector with no class at all (`WHERE status = 'GRACE_PERIOD'` returns payer and children).
 * - A class that crosses a file or a parameter under another name, or that is compared through a
 *   helper (`isPrincipal(row)`), an imported constant, or only with `'COMPLEMENTO'`, `'ACUERDO'`
 *   or `'LAPIDA'` in JS. Known today: `billing-credit.ts` and `translate-covered-period-fact.ts`
 *   of the CRM feed, and `read-signup-window.ts`, compared in another file.
 * - A table received as a parameter, or picked by a computed name; a write through a dynamic
 *   method (`db[op](subscriptions)`); `INSERT`s (a creation is not a transition); triggers.
 * - SQL built by concatenation or with `sql.identifier` / `sql.raw`; `merge into`; a tuple
 *   (`set (status, x) = (…)`); `insert … on conflict do update`; a state column set after a
 *   subquery with its own `from` or `where`; a comment between `update` and the table; a table
 *   in another schema than `public`; a class compared with a column or a bare `$1`.
 * - Callers are looked at one level up: the caller of a listed caller is not. A caller is found by
 *   the writer's name, so one that takes it by a computed name (`model[method]`) is not seen, and
 *   neither is a new caller of a `refusesItself` writer or of an `INVENTORIED` one with no list.
 *
 * It also errs the other way: a `class` is told by its name, not by its row, so `styles[el.class]`
 * or `x.class === 'PRINCIPAL'` over something that is not a subscription asks for a decision too.
 *
 * Out of its scope:
 *
 * - `packages/db/src/{schemas,migrations}`, tests, and anything outside `apps/api/src` and
 *   `packages/<name>/src`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
    compact,
    functionsOf,
    lastName,
    lineOf,
    localNames,
    nodesOf,
    parseSource,
    reExportedNames,
    symbolOf
} from './agreement-guard-scan.js';
import {
    type Evidence,
    INVENTORY_PATH,
    type Inventory,
    loadInventory,
    parseInventory
} from './agreement-propagation-inventory.js';
import { inspectSource, type Site, TABLE } from './agreement-propagation-sites.js';
import { listProductionFiles } from './succession-writers-scan.js';

/** Fewer files than this means the scan is broken, not that the tree is clean. */
export const MIN_SCANNED_FILES = 3000;

const PROPAGATION = new Set(['propagatePayerTransition']);

/** The names a file must be read with. */
interface Vocabulary {
    readonly tables: ReadonlySet<string>;
    readonly propagations: ReadonlySet<string>;
}

/** Whether a function, or one around it, calls one of `names`. */
function functionCalls(input: {
    readonly sf: ts.SourceFile;
    readonly symbol: string;
    readonly names: ReadonlySet<string>;
}): boolean {
    // Module code has no function to look into, and the whole file would prove nothing.
    if (input.symbol === '<module>') return false;
    const local = localNames({ sf: input.sf, names: input.names });
    const outermost = input.symbol.split('.')[0] ?? input.symbol;
    return (functionsOf(input.sf).get(outermost) ?? []).some((fn) =>
        [...nodesOf(fn)].some(
            (node) => ts.isCallExpression(node) && local.has(lastName(node.expression) ?? '')
        )
    );
}

/** Whether a name in a destructuring is the property it reads, not what it is renamed to. */
const takesProperty = (element: ts.BindingElement, name: ts.Identifier): boolean =>
    (element.propertyName ?? element.name) === name && ts.isObjectBindingPattern(element.parent);

/** Every use of a writer outside its own declaration: a call, or the function passed on. */
function usesOf(input: {
    readonly sources: ReadonlyMap<string, ts.SourceFile>;
    readonly file: string;
    readonly name: string;
}): readonly Site[] {
    const { sources, file, name } = input;
    const declaration = functionsOf(sources.get(file) as ts.SourceFile).get(name)?.[0];
    const isMethod = !!declaration && ts.isMethodDeclaration(declaration);
    const uses: Site[] = [];
    for (const [path, sf] of sources) {
        if (!sf.text.includes(name)) continue;
        const local = isMethod ? new Set([name]) : localNames({ sf, names: new Set([name]) });
        for (const node of nodesOf(sf)) {
            if (!ts.isIdentifier(node) || !local.has(node.text)) continue;
            const { parent } = node;
            // `const { write } = model` takes the method out: from there nobody can follow it.
            if (isMethod && ts.isBindingElement(parent) && takesProperty(parent, node)) {
                uses.push({ file: path, line: lineOf(node), symbol: symbolOf(node) });
                continue;
            }
            const isMember = ts.isPropertyAccessExpression(parent) && parent.name === node;
            const isName =
                'name' in parent && parent.name === node && !ts.isPropertyAccessExpression(parent);
            const isLink =
                ts.isImportSpecifier(parent) ||
                ts.isExportSpecifier(parent) ||
                ts.isTypeQueryNode(parent) ||
                ts.isBindingElement(parent);
            if (isName || isLink || (isMethod && !isMember)) continue;
            uses.push({ file: path, line: lineOf(node), symbol: symbolOf(node) });
        }
    }
    return uses;
}

/** Whether the code a reason rests on is still where the inventory says. */
function hasEvidence(input: {
    readonly root: string;
    readonly sources: ReadonlyMap<string, ts.SourceFile>;
    readonly entry: { readonly file: string; readonly symbol: string };
    readonly evidence: Evidence;
}): boolean {
    const { root, sources, entry, evidence } = input;
    const file = evidence.file ?? entry.file;
    const wanted = evidence.code.replace(/\s+/g, '').replace(/,(?=[)\]}])/g, '');
    let sf = sources.get(file);
    if (!sf) {
        // Constraints and triggers live in schemas and migrations, which are not scanned.
        const path = join(root, file);
        if (!existsSync(path)) return false;
        const source = readFileSync(path, 'utf8');
        if (file.endsWith('.sql'))
            return source.replace(/--.*$/gm, '').replace(/\s+/g, '').includes(wanted);
        sf = parseSource({ file, source });
    }
    const symbol = evidence.symbol ?? (evidence.file ? '<module>' : entry.symbol.split('.')[0]);
    return (functionsOf(sf).get(symbol ?? '') ?? []).some((fn) => compact(fn).includes(wanted));
}

const keyOf = (site: { readonly file: string; readonly symbol: string }) =>
    `${site.file}@${site.symbol}`;

function bySymbol(sites: readonly Site[]): ReadonlyMap<string, readonly Site[]> {
    const map = new Map<string, Site[]>();
    for (const site of sites) map.set(keyOf(site), [...(map.get(keyOf(site)) ?? []), site]);
    return map;
}

/** Compares the found sites with the declared ones, both ways. */
function matchSites(input: {
    readonly found: ReadonlyMap<string, readonly Site[]>;
    readonly declared: Inventory['writers'] | Inventory['selectors'];
    readonly what: string;
}): readonly string[] {
    const { found, declared, what } = input;
    const errors: string[] = [];
    const entries = new Map(declared.map((entry) => [keyOf(entry), entry]));
    for (const [key, sites] of found) {
        const entry = entries.get(key);
        const at = sites.map((site) => site.line).join(', ');
        const [first] = sites;
        if (!entry) errors.push(`${first?.file}:${at} ${first?.symbol} ${what} without a decision`);
        else if (entry.sites !== sites.length)
            errors.push(
                `${first?.file}:${at} ${first?.symbol} ${what} in ${sites.length} place(s), the inventory decided ${entry.sites}`
            );
    }
    for (const [key, entry] of entries)
        if (!found.has(key))
            errors.push(`${entry.file}: stale entry, ${entry.symbol} no longer ${what}`);
    return errors;
}

/** Checks that every `PROPAGATES` writer, or every caller of it, propagates. */
function checkPropagation(input: {
    readonly sources: ReadonlyMap<string, ts.SourceFile>;
    readonly inventory: Inventory;
    readonly vocabulary: Vocabulary;
}): readonly string[] {
    const { sources, inventory, vocabulary } = input;
    const errors: string[] = [];
    const names = new Set(vocabulary.propagations);
    for (const { file, symbol } of inventory.propagators) {
        const sf = sources.get(file);
        if (sf && functionCalls({ sf, symbol, names: vocabulary.propagations })) names.add(symbol);
        else errors.push(`${file}: propagator ${symbol} does not call propagatePayerTransition`);
    }
    for (const entry of inventory.writers) {
        const sf = sources.get(entry.file);
        const excused = new Set((entry.callersWithoutPayer ?? []).map(keyOf));
        if (entry.decision !== 'PROPAGATES' || !sf) continue;
        if (functionCalls({ sf, symbol: entry.symbol, names })) {
            if (excused.size)
                errors.push(`${entry.file}: ${entry.symbol} propagates, so it excuses no caller`);
            continue;
        }
        const name = entry.symbol.split('.')[0] ?? entry.symbol;
        const uses = usesOf({ sources, file: entry.file, name });
        if (!uses.length)
            errors.push(`${entry.file}: ${entry.symbol} does not propagate and nobody calls it`);
        const seen = new Set<string>();
        for (const use of uses) {
            const caller = sources.get(use.file) as ts.SourceFile;
            seen.add(keyOf(use));
            const propagates = functionCalls({ sf: caller, symbol: use.symbol, names });
            if (propagates === excused.has(keyOf(use)))
                errors.push(
                    propagates
                        ? `${use.file}:${use.line} ${use.symbol} propagates, drop its excuse in ${entry.symbol}`
                        : `${use.file}:${use.line} ${use.symbol} calls ${name}, which writes a payer's state, and does not call propagatePayerTransition`
                );
        }
        for (const key of excused)
            if (!seen.has(key)) errors.push(`${key}: stale caller of ${entry.symbol}`);
    }
    return errors;
}

/** Checks the writers that rely on their callers: none new, none gone, each with its condition. */
function checkCallers(input: {
    readonly root: string;
    readonly sources: ReadonlyMap<string, ts.SourceFile>;
    readonly writers: Inventory['writers'];
}): readonly string[] {
    const { root, sources, writers } = input;
    const errors: string[] = [];
    for (const entry of writers) {
        if (!entry.callers || !sources.has(entry.file)) continue;
        const name = entry.symbol.split('.')[0] ?? entry.symbol;
        const uses = usesOf({ sources, file: entry.file, name });
        const known = new Set(entry.callers.map(keyOf));
        for (const use of uses)
            if (!known.has(keyOf(use)))
                errors.push(
                    `${use.file}:${use.line} ${use.symbol} calls ${name}, which relies on its callers to keep an agreement out, and is not one of them`
                );
        for (const caller of entry.callers) {
            if (!uses.some((use) => keyOf(use) === keyOf(caller)))
                errors.push(`${keyOf(caller)}: stale caller of ${entry.symbol}`);
            else if (
                !hasEvidence({ root, sources, entry: caller, evidence: { code: caller.code } })
            )
                errors.push(
                    `${keyOf(caller)}: caller of ${entry.symbol} lost the code that keeps an agreement out: ${caller.code}`
                );
        }
    }
    return errors;
}

/**
 * Runs the guard over a tree.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.minScannedFiles - Scan floor; defaults to {@link MIN_SCANNED_FILES}
 * @param args.inventory - Injected inventory, for tests
 * @returns The exit code and the report
 */
export function run(
    args: {
        readonly root?: string;
        readonly minScannedFiles?: number;
        readonly inventory?: unknown;
    } = {}
): { readonly exitCode: 0 | 1; readonly output: string } {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const title =
        '=== GUARD: agreement payer writers propagate, class selectors have a decision (HOS-3594) ===';
    const fail = (errors: readonly string[]) => ({
        exitCode: 1 as const,
        output: [title, '', ...errors, '', `Decisions live in ${INVENTORY_PATH}.`].join('\n')
    });
    const files = listProductionFiles({ root });
    const minimum = Math.max(1, args.minScannedFiles ?? MIN_SCANNED_FILES);
    if (files.length < minimum)
        return fail([
            `ERROR: only ${files.length} file(s) scanned under ${root}, expected at least ${minimum}`
        ]);
    const { inventory, errors: shape } =
        args.inventory === undefined
            ? loadInventory({ root })
            : parseInventory({ value: args.inventory });
    if (!inventory) return fail(shape);

    const sources = new Map<string, ts.SourceFile>();
    for (const file of files)
        sources.set(file, parseSource({ file, source: readFileSync(join(root, file), 'utf8') }));
    const vocabulary: Vocabulary = {
        tables: reExportedNames({ files: sources.values(), names: TABLE }),
        propagations: reExportedNames({ files: sources.values(), names: PROPAGATION })
    };
    const sites = [...sources.values()].map((sf) =>
        inspectSource({ sf, tables: vocabulary.tables })
    );
    const writers = bySymbol(sites.flatMap((site) => site.writers));
    const selectors = bySymbol(sites.flatMap((site) => site.selectors));
    const errors = [
        ...shape,
        ...matchSites({
            found: writers,
            declared: inventory.writers,
            what: 'writes status or service_ends_at'
        }),
        ...matchSites({
            found: selectors,
            declared: inventory.selectors,
            what: 'selects by class'
        }),
        ...checkPropagation({ sources, inventory, vocabulary }),
        ...checkCallers({ root, sources, writers: inventory.writers })
    ];
    for (const entry of [...inventory.writers, ...inventory.selectors])
        for (const evidence of entry.evidence ?? [])
            if (!hasEvidence({ root, sources, entry, evidence }))
                errors.push(
                    `${evidence.file ?? entry.file}: ${entry.decision} of ${entry.symbol} rests on code that is gone: ${evidence.code}`
                );
    if (errors.length) return fail(errors);
    const waiting = [...inventory.writers, ...inventory.selectors].filter((e) => e.awaits).length;
    return {
        exitCode: 0,
        output: `${title}\nOK: ${writers.size} writer(s) and ${selectors.size} selector(s) decided, ${waiting} awaiting a later phase; ${files.length} production file(s) scanned`
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
