import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

export type DecisionHit = { file: string; line: number; reason: string };
export type ReaderHit = { file: string; symbol: string; line: number };
export type ScanResult = {
    scannedFiles: number;
    decisions: DecisionHit[];
    readers: ReaderHit[];
    imports: string[];
};

function importsSchemas(dir: string): boolean {
    if (!existsSync(dir)) return false;
    return readdirSync(dir, { withFileTypes: true }).some((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return importsSchemas(path);
        if (!/\.tsx?$/.test(entry.name) || /\.d\.ts$/.test(entry.name)) return false;
        const source = readFileSync(path, 'utf8');
        return source.includes("'@repo/schemas'") || source.includes('"@repo/schemas"');
    });
}

const DECLARATIONS = /(?:\.d\.ts|\.test\.[jt]sx?$)/;
function lineOf(node: ts.Node, sf: ts.SourceFile): number {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}
/**
 * Whether `type` is, or structurally contains (through unions, intersections,
 * arrays and tuples), a `BusinessLine` / `BusinessLineValue`.
 *
 * `seen` breaks cycles: a recursive alias such as
 * `type Json = string | Json[]` would otherwise recurse forever and crash the
 * guard with a RangeError (it hit `CanonicalJsonValue` in HOS-2335).
 */
function businessLineType(
    type: ts.Type,
    checker: ts.TypeChecker,
    seen: Set<ts.Type> = new Set()
): boolean {
    if (seen.has(type)) return false;
    seen.add(type);
    const symbol = type.aliasSymbol ?? type.getSymbol();
    if (symbol?.getName() === 'BusinessLine' || symbol?.getName() === 'BusinessLineValue')
        return true;
    if (type.isUnionOrIntersection())
        return type.types.some((part) => businessLineType(part, checker, seen));
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
        const element = checker.getTypeArguments(type as ts.TypeReference)[0];
        return !!element && businessLineType(element, checker, seen);
    }
    return false;
}
function hasBusinessLineAnnotation(node: ts.Node, checker: ts.TypeChecker): boolean {
    const symbols = [checker.getSymbolAtLocation(node)];
    if (ts.isPropertyAccessExpression(node)) symbols.push(checker.getSymbolAtLocation(node.name));
    for (const symbol of symbols) {
        for (const declaration of symbol?.declarations ?? []) {
            const declaredType = 'type' in declaration ? declaration.type : undefined;
            if (!declaredType) continue;
            let found = false;
            const visit = (current: ts.Node): void => {
                if (
                    ts.isTypeReferenceNode(current) &&
                    ts.isIdentifier(current.typeName) &&
                    ['BusinessLine', 'BusinessLineValue'].includes(
                        checker.getSymbolAtLocation(current.typeName)?.getName() ??
                            current.typeName.text
                    )
                )
                    found = true;
                ts.forEachChild(current, visit);
            };
            visit(declaredType);
            if (found) return true;
        }
    }
    return false;
}
function symbolName(node: ts.Node): string {
    for (let current: ts.Node | undefined = node; current; current = current.parent) {
        if ((ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) && current.name)
            return current.name.getText();
        if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name))
            return current.name.text;
    }
    return '<module>';
}

/** What one program contributes to a scan, in the order it found it. */
export type ProgramScan = {
    readonly decisions: DecisionHit[];
    readonly readers: ReaderHit[];
    readonly imports: string[];
};

const PRODUCTION_SRC = /^apps\/[^/]+\/src\/|^packages\/[^/]+\/src\//;

/**
 * The tsconfig of every app or package whose `src` imports `@repo/schemas`,
 * in the fixed order the scan visits them (`apps` then `packages`, directory
 * order). That order decides which program scans a file shared by several.
 */
export function discoverScanConfigs(input: { readonly root: string }): {
    readonly configs: string[];
} {
    const { root } = input;
    const configs = ['apps', 'packages']
        .filter((group) => existsSync(join(root, group)))
        .flatMap((group) =>
            readdirSync(join(root, group), { withFileTypes: true })
                .filter(
                    (entry) =>
                        entry.isDirectory() && importsSchemas(join(root, group, entry.name, 'src'))
                )
                .map((entry) => join(root, group, entry.name, 'tsconfig.json'))
        );
    return { configs };
}

/**
 * Builds the program for one tsconfig, or `undefined` when the config cannot
 * be parsed (the scan skips it, as it always has).
 */
export function createScanProgram(input: { readonly root: string; readonly config: string }): {
    readonly program: ts.Program | undefined;
} {
    const { root, config } = input;
    const parsed = ts.getParsedCommandLineOfConfigFile(
        config,
        {},
        {
            ...ts.sys,
            onUnRecoverableConfigFileDiagnostic: () => undefined
        }
    );
    if (!parsed) return { program: undefined };
    // Only production `src` files matter: the walk below already ignores
    // tests and declarations, but leaving them as program roots makes
    // TypeScript parse and check the whole test tree first. Dropping them
    // from `rootNames` cuts the run cost without losing any scanned file.
    const rootNames = parsed.fileNames.filter((file) => {
        const rel = relative(root, file).replaceAll('\\', '/');
        return (
            PRODUCTION_SRC.test(rel) &&
            !/\.(test|spec)\.[jt]sx?$/.test(rel) &&
            !/\.d\.ts$/.test(rel)
        );
    });
    return { program: ts.createProgram({ rootNames, options: parsed.options }) };
}

/**
 * Every production source file of `program` the scan may visit, as
 * repo-relative paths in the program's own file order. Which of them this
 * program actually scans depends on the programs before it; see
 * {@link assignScanOwnership}.
 */
export function listScanCandidates(input: {
    readonly root: string;
    readonly program: ts.Program | undefined;
}): { readonly files: string[] } {
    const { root, program } = input;
    if (!program) return { files: [] };
    const files: string[] = [];
    const seen = new Set<string>();
    for (const sourceFile of program.getSourceFiles()) {
        const file = relative(root, sourceFile.fileName).replaceAll('\\', '/');
        if (!PRODUCTION_SRC.test(file) || DECLARATIONS.test(file) || seen.has(file)) continue;
        seen.add(file);
        files.push(file);
    }
    return { files };
}

/**
 * Splits candidates among programs the way the sequential scan always has: a
 * file belongs to the FIRST program (in config order) that contains it, and is
 * scanned with that program's checker only.
 *
 * @param input.candidates - Each program's {@link listScanCandidates}, in config order
 * @returns The files each program scans, in the same order
 */
export function assignScanOwnership(input: {
    readonly candidates: readonly (readonly string[])[];
}): {
    readonly owned: string[][];
} {
    const claimed = new Set<string>();
    const owned = input.candidates.map((files) => {
        const mine = files.filter((file) => !claimed.has(file));
        for (const file of mine) claimed.add(file);
        return mine;
    });
    return { owned };
}

/**
 * Runs every G-FAC-03 rule over the files of `program` listed in `files`,
 * in the program's file order, with that program's type checker.
 */
export function scanProgramFiles(input: {
    readonly root: string;
    readonly program: ts.Program | undefined;
    readonly files: ReadonlySet<string>;
}): ProgramScan {
    const { root, program, files } = input;
    const decisions: DecisionHit[] = [];
    const readers: ReaderHit[] = [];
    const imports: string[] = [];
    if (!program) return { decisions, readers, imports };
    const checker = program.getTypeChecker();
    for (const sourceFile of program.getSourceFiles()) {
        const file = relative(root, sourceFile.fileName).replaceAll('\\', '/');
        if (!files.has(file)) continue;
        const verticalsDir = 'packages/verticals/src/listing-sections/';
        const permittedDecision = file.startsWith(verticalsDir);
        const addDecision = (node: ts.Node, reason: string) => {
            if (!permittedDecision)
                decisions.push({ file, line: lineOf(node, sourceFile), reason });
        };
        const visit = (node: ts.Node): void => {
            if (
                (ts.isPropertyAccessExpression(node) &&
                    (node.name.text === 'businessLines' || node.name.text === 'business_lines')) ||
                (ts.isElementAccessExpression(node) &&
                    node.argumentExpression &&
                    ts.isStringLiteral(node.argumentExpression) &&
                    node.argumentExpression.text === 'businessLines')
            ) {
                readers.push({
                    file,
                    symbol: symbolName(node),
                    line: lineOf(node, sourceFile)
                });
            }
            if (
                ts.isBindingElement(node) &&
                (node.propertyName?.getText(sourceFile) === 'businessLines' ||
                    node.propertyName?.getText(sourceFile) === 'business_lines' ||
                    (!node.propertyName &&
                        ts.isIdentifier(node.name) &&
                        (node.name.text === 'businessLines' ||
                            node.name.text === 'business_lines')))
            ) {
                readers.push({
                    file,
                    symbol: symbolName(node),
                    line: lineOf(node, sourceFile)
                });
            }
            // The persisted column is `business_lines`. Raw SQL
            // (`sql\`... business_lines ...\``), Drizzle's column name
            // (`text('business_lines')`) and any string literal naming the
            // column are reads of the same data as `.businessLines`; a new
            // one outside the inventory must turn the guard red.
            if (ts.isStringLiteral(node) && node.text === 'business_lines') {
                readers.push({
                    file,
                    symbol: symbolName(node),
                    line: lineOf(node, sourceFile)
                });
            }
            if (
                ts.isTaggedTemplateExpression(node) &&
                ts.isIdentifier(node.tag) &&
                node.tag.text === 'sql' &&
                node.template.getText(sourceFile).includes('business_lines')
            ) {
                readers.push({
                    file,
                    symbol: symbolName(node),
                    line: lineOf(node, sourceFile)
                });
            }
            if (
                ts.isImportDeclaration(node) &&
                node.importClause?.namedBindings &&
                ts.isNamedImports(node.importClause.namedBindings)
            ) {
                const imported = node.importClause.namedBindings.elements.some((e) =>
                    ['BUSINESS_LINES', 'BUSINESS_LINE_RULES'].includes(
                        e.propertyName?.text ?? e.name.text
                    )
                );
                if (imported) imports.push(file);
            }
            if (
                ts.isBinaryExpression(node) &&
                [
                    ts.SyntaxKind.EqualsEqualsEqualsToken,
                    ts.SyntaxKind.ExclamationEqualsEqualsToken,
                    ts.SyntaxKind.EqualsEqualsToken,
                    ts.SyntaxKind.ExclamationEqualsToken
                ].includes(node.operatorToken.kind)
            ) {
                if (
                    businessLineType(checker.getTypeAtLocation(node.left), checker) ||
                    businessLineType(checker.getTypeAtLocation(node.right), checker) ||
                    hasBusinessLineAnnotation(node.left, checker) ||
                    hasBusinessLineAnnotation(node.right, checker)
                )
                    addDecision(node, 'comparison operand has type BusinessLine');
            }
            if (
                ts.isSwitchStatement(node) &&
                businessLineType(checker.getTypeAtLocation(node.expression), checker)
            )
                addDecision(node, 'switch operand has type BusinessLine');
            if (
                ts.isElementAccessExpression(node) &&
                node.argumentExpression &&
                businessLineType(checker.getTypeAtLocation(node.argumentExpression), checker)
            )
                addDecision(node, 'index has type BusinessLine');
            if (
                ts.isPropertyAssignment(node) &&
                ts.isComputedPropertyName(node.name) &&
                businessLineType(checker.getTypeAtLocation(node.name.expression), checker)
            )
                addDecision(node, 'object key has type BusinessLine');
            if (
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                ['includes', 'some', 'indexOf', 'every', 'find'].includes(node.expression.name.text)
            ) {
                const receiver = checker.getTypeAtLocation(node.expression.expression);
                const callbackHasBusinessLine = node.arguments.some((arg) => {
                    if (!ts.isArrowFunction(arg) && !ts.isFunctionExpression(arg)) return false;
                    return arg.parameters.some((param) =>
                        businessLineType(checker.getTypeAtLocation(param), checker)
                    );
                });
                if (
                    businessLineType(receiver, checker) ||
                    hasBusinessLineAnnotation(node.expression.expression, checker) ||
                    callbackHasBusinessLine
                )
                    addDecision(node, `${node.expression.name.text} operates on BusinessLine`);
            }
            ts.forEachChild(node, visit);
        };
        visit(sourceFile);
    }
    return { decisions, readers, imports };
}

/**
 * Joins per-program scans, given in config order, into the scan result.
 */
export function mergeProgramScans(input: {
    readonly scans: readonly ProgramScan[];
    readonly scannedFiles: number;
}): ScanResult {
    return {
        scannedFiles: input.scannedFiles,
        decisions: input.scans.flatMap((scan) => scan.decisions),
        readers: input.scans.flatMap((scan) => scan.readers),
        imports: [...new Set(input.scans.flatMap((scan) => scan.imports))]
    };
}

/**
 * Scans every schema-importing project in one process, one program at a time.
 * {@link scanBusinessLineDecisionsInParallel} returns the same result faster.
 */
export function scanBusinessLineDecisions(root: string): ScanResult {
    const { configs } = discoverScanConfigs({ root });
    const claimed = new Set<string>();
    const scans: ProgramScan[] = [];
    for (const config of configs) {
        const { program } = createScanProgram({ root, config });
        const { files } = listScanCandidates({ root, program });
        const {
            owned: [, mine = []]
        } = assignScanOwnership({ candidates: [[...claimed], files] });
        for (const file of mine) claimed.add(file);
        scans.push(scanProgramFiles({ root, program, files: new Set(mine) }));
    }
    return mergeProgramScans({ scans, scannedFiles: claimed.size });
}
