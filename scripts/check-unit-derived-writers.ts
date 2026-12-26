/**
 * HOS-4478 (HOS-55, invariant I-10) — the price, capacity, bedrooms, bathrooms and beds of a complex
 * or hotel come from its units, and only `recomputeUnitDerivedFields` writes them.
 *
 * They live in the `price` and `extra_info` columns of `accommodations`, the same ones a common
 * listing uses. A second writer leaves the search and the cards with values no unit has.
 *
 * What it does: reads the production sources of `apps/*\/src` and `packages/*\/src` with the
 * TypeScript AST and fails when a file outside the closed list writes `price` or `extraInfo` with:
 * - (drizzle) `<db>.update(accommodations).set(...)`. A `set` whose object is not written in the
 *   file fails too: the guard cannot tell what it carries;
 * - (model) `update` or `updateById` of `AccommodationModel`, when the object names the column;
 * - (sql) a text that says `UPDATE accommodations SET ... price|extra_info = ...`.
 *
 * The object is followed inside its file: a literal, a `const` that holds one, a conditional, and
 * the spreads of any of them. The closed list has a reason and an exact count per file; one that no
 * longer matches what its file does fails too.
 *
 * What it does NOT see:
 * - the generic edit, `AccommodationService.update(actor, id, data)`: its data arrives from
 *   outside. The service itself refuses those fields on a complex or hotel (HOS-55 U3.10);
 * - a model `update` whose data comes from a parameter, a call or another file;
 * - creations (`insert`, `create`, `onConflictDoUpdate`): a complex or hotel is born without them;
 * - a key added after the object was made (`patch.price = ...`) or written with a computed name;
 * - a receiver whose type is declared in another file, unless its name says it is the model;
 * - SQL whose table or column name is built in variables, and `.sql` files;
 * - whether the write reaches a common listing or a complex: it asks for a reason in both cases.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createModelResolver, type ModelTarget, unwrap } from './lib/accommodation-media-receiver';

const SOURCE_FILE = /^(?:apps|packages)\/[^/]+\/src\/.+\.tsx?$/;
const TEST_FILE = /(?:\.(?:test|spec)\.tsx?$)|(?:^|\/)(?:test|tests|__tests__)\//;
const HINT = /accommodations|AccommodationModel/i;
const TARGET: ModelTarget = {
    modelClass: 'AccommodationModel',
    modelInstance: 'accommodationModel',
    table: 'accommodations'
};
const COLUMNS: ReadonlySet<string> = new Set(['price', 'extraInfo']);
const MODEL_WRITES: ReadonlySet<string> = new Set(['update', 'updateById']);
const SQL_WRITE =
    /\bupdate\s+(?:only\s+)?(?:"?public"?\.)?"?accommodations"?\s[^;]*?\bset\b[^;]*?\b(?:price|extra_info)"?\s*=/i;
/** How many names may stand between a `set` and its literal. Stops a cycle. */
const MAX_DEPTH = 8;

/** A file that may write the columns. */
export type WriterException = {
    readonly file: string;
    /** How many writes the file has. One more or one less fails. */
    readonly writes: number;
    readonly why: string;
};

/** The closed list of writers. */
export const WRITER_EXCEPTIONS: readonly WriterException[] = [
    {
        file: 'packages/service-core/src/services/accommodation-unit/recompute-unit-derived-fields.ts',
        writes: 1,
        why: 'recomputeUnitDerivedFields, the one writer.'
    },
    {
        file: 'packages/service-core/src/services/accommodation/accommodation.service.ts',
        writes: 1,
        why: '_afterUpdate merges aiAssistedFields into extraInfo and puts back the other keys as it read them in the same transaction.'
    }
];

/** One write of the columns. */
export type WriterFinding = {
    readonly line: number;
    readonly rule: 'drizzle' | 'model' | 'sql';
    readonly what: string;
};

/** The columns an object names, and whether the whole object could be read. */
type ObjectKeys = { readonly columns: readonly string[]; readonly readable: boolean };

const UNREADABLE: ObjectKeys = { columns: [], readable: false };

function merge(parts: readonly ObjectKeys[]): ObjectKeys {
    return {
        columns: [...new Set(parts.flatMap(({ columns }) => columns))],
        readable: parts.every(({ readable }) => readable)
    };
}

/**
 * Finds the writes of the columns in one file.
 *
 * @param args.file - Repository-relative path
 * @param args.source - The file's text
 * @returns The writes found
 */
export function findDerivedWrites(args: {
    readonly file: string;
    readonly source: string;
}): readonly WriterFinding[] {
    const sourceFile = ts.createSourceFile(args.file, args.source, ts.ScriptTarget.Latest, true);
    const resolver = createModelResolver({ sourceFile, target: TARGET });
    const findings: WriterFinding[] = [];
    const constants = new Map<string, ts.Expression[]>();

    function collect(node: ts.Node): void {
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.initializer &&
            node.parent.flags & ts.NodeFlags.Const
        ) {
            const name = node.name.text;
            constants.set(name, [...(constants.get(name) ?? []), node.initializer]);
        }
        ts.forEachChild(node, collect);
    }
    collect(sourceFile);

    function keysOf(expression: ts.Expression, depth = 0): ObjectKeys {
        if (depth > MAX_DEPTH) return UNREADABLE;
        const node = unwrap(expression);
        if (ts.isConditionalExpression(node)) {
            return merge([keysOf(node.whenTrue, depth + 1), keysOf(node.whenFalse, depth + 1)]);
        }
        if (ts.isIdentifier(node)) {
            const values = constants.get(node.text);
            return values ? merge(values.map((value) => keysOf(value, depth + 1))) : UNREADABLE;
        }
        if (!ts.isObjectLiteralExpression(node)) return UNREADABLE;
        return merge(
            node.properties.map((property) => {
                if (ts.isSpreadAssignment(property)) return keysOf(property.expression, depth + 1);
                const { name } = property;
                if (!name || !(ts.isIdentifier(name) || ts.isStringLiteralLike(name))) {
                    return UNREADABLE;
                }
                return { columns: COLUMNS.has(name.text) ? [name.text] : [], readable: true };
            })
        );
    }

    function add(node: ts.Node, rule: WriterFinding['rule'], what: string): void {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        findings.push({ line: line + 1, rule, what });
    }

    /** True for `<db>.update(accommodations)`. */
    function isTableUpdate(expression: ts.Expression): boolean {
        const node = unwrap(expression);
        if (!ts.isCallExpression(node)) return false;
        const callee = unwrap(node.expression);
        const [table] = node.arguments;
        return (
            ts.isPropertyAccessExpression(callee) &&
            callee.name.text === 'update' &&
            table !== undefined &&
            resolver.isTable(table)
        );
    }

    function visitCall(call: ts.CallExpression): void {
        const callee = unwrap(call.expression);
        if (!ts.isPropertyAccessExpression(callee)) return;
        const method = callee.name.text;
        const [first, second] = call.arguments;
        if (method === 'set' && first && isTableUpdate(callee.expression)) {
            const { columns, readable } = keysOf(first);
            if (columns.length > 0) {
                add(call, 'drizzle', `update(accommodations) sets ${columns.join(', ')}`);
            } else if (!readable) {
                add(call, 'drizzle', 'update(accommodations) sets an object not written here');
            }
            return;
        }
        if (
            MODEL_WRITES.has(method) &&
            second &&
            resolver.isModel({ node: callee.expression, method })
        ) {
            const { columns } = keysOf(second);
            if (columns.length > 0) {
                add(call, 'model', `${method} of the model writes ${columns.join(', ')}`);
            }
        }
    }

    function visitText(node: ts.Node, text: string): void {
        if (SQL_WRITE.test(text)) add(node, 'sql', 'updates accommodations with SQL');
    }

    /** The SQL of a template, with a table or column interpolated from the schema by its name. */
    function templateText(template: ts.TemplateExpression): string {
        return template.templateSpans.reduce((all, { expression, literal }) => {
            const node = unwrap(expression);
            let name = '?';
            if (resolver.isTable(node)) name = 'accommodations';
            else if (ts.isPropertyAccessExpression(node) && resolver.isTable(node.expression)) {
                name = node.name.text === 'extraInfo' ? 'extra_info' : node.name.text;
            }
            return `${all}${name}${literal.text}`;
        }, template.head.text);
    }

    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) visitCall(node);
        else if (ts.isStringLiteralLike(node)) visitText(node, node.text);
        else if (ts.isTemplateExpression(node)) visitText(node, templateText(node));
        ts.forEachChild(node, visit);
    }
    visit(sourceFile);
    return findings;
}

function listSources(root: string): readonly string[] {
    const output = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    });
    return output
        .split('\0')
        .filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file))
        .filter((file) => existsSync(join(root, file)));
}

const HOW_TO_FIX =
    'Change the groups or units and call recomputeUnitDerivedFields in the same transaction. A write that never reaches a complex or hotel goes in WRITER_EXCEPTIONS with its reason.';

/**
 * Runs the guard over a repository tree.
 *
 * @param args.root - Repository root (defaults to this repository)
 * @param args.exceptions - The closed list of writers (defaults to {@link WRITER_EXCEPTIONS})
 * @returns The exit code and the text to print
 */
export function run(
    args: { readonly root?: string; readonly exceptions?: readonly WriterException[] } = {}
): { readonly exitCode: number; readonly output: string } {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const exceptions = args.exceptions ?? WRITER_EXCEPTIONS;
    const failures: string[] = [];
    const allowed = new Map<string, readonly WriterFinding[]>();
    const files = listSources(root);
    for (const file of files) {
        const source = readFileSync(join(root, file), 'utf8');
        if (!HINT.test(source)) continue;
        const findings = findDerivedWrites({ file, source });
        if (exceptions.some((row) => row.file === file)) {
            allowed.set(file, findings);
            continue;
        }
        failures.push(
            ...findings.map(({ rule, line, what }) => `FAIL (${rule}) ${file}:${line} ${what}`)
        );
    }
    for (const { file, writes } of exceptions) {
        const found = allowed.get(file) ?? [];
        if (found.length === writes) continue;
        const lines = found.map(({ line }) => line).join(', ') || 'none';
        failures.push(
            `FAIL (exception) ${file} is listed with ${writes} write(s) and has ${found.length} (lines: ${lines}): fix the write or the list`
        );
    }
    if (failures.length > 0) {
        return { exitCode: 1, output: [...failures, HOW_TO_FIX].join('\n') };
    }
    return {
        exitCode: 0,
        output: `OK unit-derived-writers: ${files.length} files, ${exceptions.length} listed writers of price and extraInfo`
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const result = run();
    (result.exitCode === 0 ? console.log : console.error)(result.output);
    process.exit(result.exitCode);
}
