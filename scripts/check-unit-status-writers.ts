/**
 * HOS-4480 (HOS-55) — a unit of a complex or hotel changes its `status` in one place.
 *
 * Publishing a unit is what uses the owner's cap. `applyUnitVisibility` checks the cap, what the
 * unit is missing and the last operative unit, under the publication lock. A second writer of
 * `accommodation_unit.status` skips the three, and leaves the price of the listing without its unit.
 *
 * What it does: reads the production sources of `apps/*\/src` and `packages/*\/src` with the
 * TypeScript AST and fails when:
 * - (drizzle) `<db>.update(accommodationUnits).set(...)` names `status`, or its object cannot be
 *   read in the file;
 * - (insert) `<db>.insert(accommodationUnits)...` gives a `status` other than the literal `'DRAFT'`;
 * - (model) `create`, `update` or `updateById` of `AccommodationUnitModel` names `status`;
 * - (sql) a text says `UPDATE accommodation_unit SET ... status = ...`;
 * - (door) a file other than the ones in `DOORS` touches `setStatuses` of the model or
 *   `writeUnitStatuses` of the publication port.
 *
 * Only `accommodationUnit.model.ts` may write the column, exactly once. A deletion is accepted
 * anywhere: an object with `status: 'DRAFT'` that also sets `deletedAt` to something that is not
 * `null` takes the unit away, it never shows one.
 *
 * It also fails when it scanned no file, or when a door is no longer used where it should.
 *
 * What it does NOT see:
 * - a model `update` whose data comes from a parameter, a call or another file;
 * - a key added after the object was made (`patch.status = ...`) or written with a computed name;
 * - a door reached by a computed name (`tx[name]`) or handed over by destructuring;
 * - a receiver whose type is declared in another file, unless its name says it is the model;
 * - SQL whose table or column name is built in variables, and `.sql` files;
 * - whether `unit-publication.ts` checks the cap before writing: its tests do;
 * - who sets `outOfService`, which also decides whether a unit is offered.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createModelResolver, type ModelTarget, unwrap } from './lib/accommodation-media-receiver';
import { createObjectReader } from './lib/object-reader';

const SOURCE_FILE = /^(?:apps|packages)\/[^/]+\/src\/.+\.tsx?$/;
const TEST_FILE = /(?:\.(?:test|spec)\.tsx?$)|(?:^|\/)(?:test|tests|__tests__)\//;
const HINT = /accommodationUnit|accommodation_unit|setStatuses|writeUnitStatuses/i;
const TARGET: ModelTarget = {
    modelClass: 'AccommodationUnitModel',
    modelInstance: 'accommodationUnitModel',
    table: 'accommodationUnits'
};
/** Methods of the model that write, and which argument carries the data. */
const MODEL_WRITES: Readonly<Record<string, number>> = { create: 0, update: 1, updateById: 1 };
const SQL_WRITE =
    /\bupdate\s+(?:only\s+)?(?:"?public"?\.)?"?accommodation_unit"?\s[^;]*?\bset\b[^;]*?\bstatus"?\s*=/i;

/** The one file that writes the column. */
export const WRITER_FILE = 'packages/db/src/models/accommodation/accommodationUnit.model.ts';

/**
 * The two methods that lead to the writer, and the files that may use each. Every one of them has
 * to use it. The second `setStatuses` is the port of the example data, which cannot import the
 * API, runs only on a local or test database and publishes through `applyUnitVisibility`.
 */
export const DOORS: Readonly<Record<string, readonly string[]>> = {
    setStatuses: [
        'apps/api/src/utils/listing-publication/unit-ports.ts',
        'packages/seed/src/test-users/unitListings.publication.ts'
    ],
    writeUnitStatuses: ['packages/verticals/src/publication/unit-publication.ts']
};

/** One write of the column, or one use of a door. */
export type StatusFinding = {
    readonly line: number;
    readonly rule: 'drizzle' | 'insert' | 'model' | 'sql' | 'door';
    readonly what: string;
};

/**
 * Finds the writes of the status and the uses of its doors in one file.
 *
 * @param args.file - Repository-relative path
 * @param args.source - The file's text
 * @returns What was found, wherever it is allowed or not
 */
export function findStatusWrites(args: {
    readonly file: string;
    readonly source: string;
}): readonly StatusFinding[] {
    const sourceFile = ts.createSourceFile(args.file, args.source, ts.ScriptTarget.Latest, true);
    const resolver = createModelResolver({ sourceFile, target: TARGET });
    const reader = createObjectReader({ sourceFile });
    const findings: StatusFinding[] = [];

    function add(node: ts.Node, rule: StatusFinding['rule'], what: string): void {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        findings.push({ line: line + 1, rule, what });
    }

    const isDraft = (value: ts.Expression | undefined): boolean =>
        value !== undefined && ts.isStringLiteralLike(value) && value.text === 'DRAFT';

    /** Reads the data of a write: whether it names the status, and whether it is a deletion. */
    function readData(expression: ts.Expression) {
        const { keys, readable } = reader.read(expression);
        const statuses = keys.filter(({ name }) => name === 'status');
        const deletes = keys.some(
            ({ name, value }) => name === 'deletedAt' && value?.kind !== ts.SyntaxKind.NullKeyword
        );
        const onlyDraft = statuses.every(({ value }) => isDraft(value));
        return { named: statuses.length > 0, onlyDraft, deletion: onlyDraft && deletes, readable };
    }

    /** The method called on the table, when the expression is `<db>.<method>(accommodationUnits)`. */
    function tableCall(expression: ts.Expression): string | undefined {
        const node = unwrap(expression);
        if (!ts.isCallExpression(node)) return undefined;
        const callee = unwrap(node.expression);
        const [table] = node.arguments;
        return ts.isPropertyAccessExpression(callee) && table && resolver.isTable(table)
            ? callee.name.text
            : undefined;
    }

    /** Looks for a `status` that is not `'DRAFT'` in the rows of an insert, however they are made. */
    function visitRows(node: ts.Node): void {
        if (ts.isObjectLiteralExpression(node)) {
            const { named, onlyDraft } = readData(node);
            if (named && !onlyDraft) add(node, 'insert', 'creates a unit that is not a draft');
            return;
        }
        if (ts.isIdentifier(node)) {
            const { named, onlyDraft } = readData(node);
            if (named && !onlyDraft) add(node, 'insert', 'creates a unit that is not a draft');
            return;
        }
        ts.forEachChild(node, visitRows);
    }

    function visitCall(call: ts.CallExpression): void {
        const callee = unwrap(call.expression);
        if (!ts.isPropertyAccessExpression(callee)) return;
        const method = callee.name.text;
        const [first] = call.arguments;
        if (method === 'set' && first && tableCall(callee.expression) === 'update') {
            const { named, deletion, readable } = readData(first);
            if (named && !deletion) add(call, 'drizzle', 'update(accommodationUnits) sets status');
            else if (!readable) {
                add(call, 'drizzle', 'update(accommodationUnits) sets an object not written here');
            }
            return;
        }
        if (method === 'values' && first && tableCall(callee.expression) === 'insert') {
            visitRows(first);
            return;
        }
        const position = Object.hasOwn(MODEL_WRITES, method) ? MODEL_WRITES[method] : undefined;
        const data = position === undefined ? undefined : call.arguments[position];
        if (!data || !resolver.isModel({ node: callee.expression, method })) return;
        const { named, onlyDraft, deletion } = readData(data);
        if (named && !(method === 'create' ? onlyDraft : deletion)) {
            add(call, 'model', `${method} of the model writes status`);
        }
    }

    function visitText(node: ts.Node, text: string): void {
        if (SQL_WRITE.test(text)) add(node, 'sql', 'updates the status with SQL');
    }

    /** The SQL of a template, with a table or column interpolated from the schema by its name. */
    function templateText(template: ts.TemplateExpression): string {
        return template.templateSpans.reduce((all, { expression, literal }) => {
            const node = unwrap(expression);
            let name = '?';
            if (resolver.isTable(node)) name = 'accommodation_unit';
            else if (ts.isPropertyAccessExpression(node) && resolver.isTable(node.expression)) {
                name = node.name.text;
            }
            return `${all}${name}${literal.text}`;
        }, template.head.text);
    }

    function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) visitCall(node);
        else if (ts.isStringLiteralLike(node)) visitText(node, node.text);
        else if (ts.isTemplateExpression(node)) visitText(node, templateText(node));
        if (ts.isPropertyAccessExpression(node) && Object.hasOwn(DOORS, node.name.text)) {
            add(node.name, 'door', node.name.text);
        }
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
    'Publish and hide units with applyUnitVisibility (packages/verticals/src/publication/unit-publication.ts), inside withPublicationLock.';

/**
 * Runs the guard over a repository tree.
 *
 * @param args.root - Repository root (defaults to this repository)
 * @returns The exit code and the text to print
 */
export function run(args: { readonly root?: string } = {}): {
    readonly exitCode: number;
    readonly output: string;
} {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const files = listSources(root);
    if (files.length === 0) {
        return { exitCode: 1, output: 'FAIL unit-status-writers: scanned no file' };
    }
    const failures: string[] = [];
    const usedDoors = new Set<string>();
    let writes = 0;
    for (const file of files) {
        const source = readFileSync(join(root, file), 'utf8');
        if (!HINT.test(source)) continue;
        for (const { rule, line, what } of findStatusWrites({ file, source })) {
            if (rule === 'door' && DOORS[what]?.includes(file)) usedDoors.add(`${what} ${file}`);
            else if (rule !== 'door' && file === WRITER_FILE) writes += 1;
            else failures.push(`FAIL (${rule}) ${file}:${line} ${what}`);
        }
    }
    if (writes !== 1) {
        failures.push(
            `FAIL (writer) ${WRITER_FILE} must write the status once, and does ${writes}`
        );
    }
    for (const [door, allowed] of Object.entries(DOORS)) {
        for (const file of allowed) {
            if (usedDoors.has(`${door} ${file}`)) continue;
            failures.push(`FAIL (door) ${file} no longer uses ${door}`);
        }
    }
    if (failures.length > 0) {
        return { exitCode: 1, output: [...failures, HOW_TO_FIX].join('\n') };
    }
    return {
        exitCode: 0,
        output: `OK unit-status-writers: ${files.length} files, one writer of the status of a unit`
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const result = run();
    (result.exitCode === 0 ? console.log : console.error)(result.output);
    process.exit(result.exitCode);
}
