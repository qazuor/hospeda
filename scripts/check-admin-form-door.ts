/**
 * HOS-4298 (F4.14, AC-F4-2.7): a form of the admin panel is only created through the common
 * door, `lib/forms`, or by the entity mold, `components/entity-form`.
 *
 * Any other shipped source of `apps/admin/src` that takes a VALUE able to create a form from
 * `@tanstack/react-form` fails: `useForm`, `FormApi` or `createFormHook` by name, the whole
 * module (`import * as`, a default import, `require`, `import()`, `export *`). `import type`
 * and type-only specifiers are allowed, as are the other values (`useSelector`).
 *
 * The exceptions are the closed list of {@link DOOR_FILES}, file by file. An entry that no
 * longer exists, or that no longer creates a form, fails too.
 *
 * What it does NOT see: a maker re-exported by a file of the list and imported from there, the
 * same library under another package name (`@tanstack/form-core`), a module name built at run
 * time, and a form made by hand with `useState`.
 *
 * Exit codes: 0 = clean; 1 = a violation, a dead exception, or a scan that read nothing.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { invokedDirectly } from './lib/invoked-directly.js';
import { ADMIN_SRC, readShippedSources, type SourceText } from './lib/panel-program.js';

const LIBRARY = '@tanstack/react-form';
const MAKERS = /^(?:useForm|FormApi|createFormHook)$/;

/** The files that may create a form with the library. */
export const DOOR_FILES: readonly string[] = [
    `${ADMIN_SRC}/lib/forms/use-app-form.ts`,
    `${ADMIN_SRC}/components/entity-form/providers/EntityFormProvider.tsx`
];

/** One place that takes a form maker from the library. */
export interface DoorViolation {
    readonly file: string;
    readonly line: number;
    /** What is taken: the name, or `*` for the whole module. */
    readonly taken: string;
}

/** The names a statement takes that can create a form; `*` for the whole module. */
function takenBy(node: ts.Node): readonly string[] {
    const isLibrary = (specifier: ts.Node | undefined) =>
        specifier !== undefined && ts.isStringLiteralLike(specifier) && specifier.text === LIBRARY;
    if (ts.isImportDeclaration(node) && isLibrary(node.moduleSpecifier)) {
        const clause = node.importClause;
        if (!clause || clause.isTypeOnly) return [];
        const bindings = clause.namedBindings;
        const whole = clause.name ? ['*'] : [];
        if (!bindings) return whole;
        if (ts.isNamespaceImport(bindings)) return ['*'];
        return [
            ...whole,
            ...bindings.elements
                .filter((element) => !element.isTypeOnly)
                .map((element) => (element.propertyName ?? element.name).text)
                .filter((name) => MAKERS.test(name))
        ];
    }
    if (ts.isExportDeclaration(node) && isLibrary(node.moduleSpecifier)) {
        if (node.isTypeOnly) return [];
        const clause = node.exportClause;
        if (!clause || ts.isNamespaceExport(clause)) return ['*'];
        return clause.elements
            .filter((element) => !element.isTypeOnly)
            .map((element) => (element.propertyName ?? element.name).text)
            .filter((name) => MAKERS.test(name));
    }
    if (ts.isCallExpression(node) && isLibrary(node.arguments[0])) {
        const callee = node.expression;
        const loads =
            callee.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(callee) && callee.text === 'require');
        return loads ? ['*'] : [];
    }
    return [];
}

/**
 * Reads every place that takes a form maker from the library.
 *
 * @param input - `files`: the sources to read.
 */
export function findFormMakers({
    files
}: {
    readonly files: readonly SourceText[];
}): readonly DoorViolation[] {
    return files.flatMap(({ file, source }) => {
        const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
        const found: DoorViolation[] = [];
        const visit = (node: ts.Node): void => {
            for (const taken of takenBy(node))
                found.push({
                    file,
                    line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
                    taken
                });
            ts.forEachChild(node, visit);
        };
        visit(tree);
        return found;
    });
}

/**
 * Judges the sources against the closed list of exceptions.
 *
 * @param input - `files`: the sources of the panel; `door`: the exceptions.
 * @returns One message per violation and per dead exception.
 */
export function evaluate({
    files,
    door = DOOR_FILES
}: {
    readonly files: readonly SourceText[];
    readonly door?: readonly string[];
}): readonly string[] {
    const makers = findFormMakers({ files });
    const present = new Set(files.map(({ file }) => file));
    const violations = makers
        .filter(({ file }) => !door.includes(file))
        .map(
            ({ file, line, taken }) =>
                `${file}:${line} takes ${taken === '*' ? 'the whole module' : `\`${taken}\``} from ${LIBRARY}. Create the form with useAppForm of @/lib/forms, or with the entity mold.`
        );
    const dead = door.flatMap((file) => {
        if (!present.has(file)) return [`Exception ${file} names a file that does not exist.`];
        return makers.some((maker) => maker.file === file)
            ? []
            : [`Exception ${file} no longer creates a form: take it out of the list.`];
    });
    return [...violations, ...dead];
}

/** Runs the check on this repository and returns the exit code. */
function main(): number {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const files = readShippedSources({ root: repoRoot, trees: [ADMIN_SRC] });
    if (files.length === 0) {
        console.error(`check-admin-form-door: FAIL — no source was found in ${ADMIN_SRC}`);
        return 1;
    }
    const failures = evaluate({ files });
    for (const failure of failures) console.error(failure);
    (failures.length ? console.error : console.log)(
        `check-admin-form-door: ${failures.length ? 'FAIL' : 'OK'} — ${files.length} files read`
    );
    return failures.length ? 1 : 0;
}

if (invokedDirectly(import.meta.url)) process.exitCode = main();
