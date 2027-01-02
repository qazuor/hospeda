/**
 * Finds the places where the admin panel writes one of our ids on the screen (HOS-4597).
 *
 * An "id" is a name spelled `id`, `ids`, `somethingId`, `somethingIds` or `somethingID`, read
 * as a variable, a property or an element access. See `check-admin-raw-ids.ts` for what this
 * does not see.
 */
import ts from 'typescript';
import type { SourceText } from './panel-program.js';

/** The rule a place broke. */
export type RawIdKind =
    | 'jsx-text'
    | 'text-prop'
    | 'fallback'
    | 'truncated'
    | 'column'
    | 'joined'
    | 'translation-param'
    | 'uuid-copy';

/** One place that shows an id. */
export interface RawIdSite {
    readonly file: string;
    readonly line: number;
    readonly kind: RawIdKind;
    readonly text: string;
}

const ID_NAME = /^(?:id|ids|ID|UUID|uuid|[a-z][A-Za-z0-9]*(?:Id|Ids|ID|Uuid))$/;
const ONE_ID_NAME = /^(?:id|ID|UUID|uuid|[a-z][A-Za-z0-9]*(?:Id|ID|Uuid))$/;
const HUMAN_NAME = /name|title|label|mail|slug/i;
const TEXT_PROPS =
    /^(?:title|label|description|message|subtitle|heading|subject|alt|placeholder|aria-label|children)$/;
const TRANSLATORS = /^(?:t|tr|tAny|translate|tPlural)$/;
const SHAPERS = /^(?:slice|substring|substr|toString|toUpperCase|toLowerCase|trim|join)$/;
const CUTTERS = /^(?:slice|substring|substr)$/;
const CELLS = /^(?:cell|widgetRenderer)$/;
/** A separator a person reads. `join(',')` builds a query string. */
const READABLE_SEPARATOR = /[\s·]/;

/** Takes off the syntax that does not change a value: parentheses, `as`, `!`, `satisfies`. */
function bare(node: ts.Expression): ts.Expression {
    return ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isNonNullExpression(node) ||
        ts.isSatisfiesExpression(node)
        ? bare(node.expression)
        : node;
}

/** The last name of a variable, property or element access, or `null`. */
function lastName(node: ts.Expression): string | null {
    const value = bare(node);
    if (ts.isIdentifier(value)) return value.text;
    if (ts.isPropertyAccessExpression(value)) return value.name.text;
    if (ts.isElementAccessExpression(value) && ts.isStringLiteralLike(value.argumentExpression))
        return value.argumentExpression.text;
    return null;
}

/** `errors.ownerId` is the message of the `ownerId` field, not an id. */
const isFieldError = (node: ts.Expression): boolean =>
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
    /errors$/i.test(lastName(node.expression) ?? '');

const isFallbackOperator = (kind: ts.SyntaxKind) =>
    kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken;

/** Whether some operand of a `??` / `||` chain is a name a person reads. */
function offersAName(node: ts.Expression): boolean {
    const value = bare(node);
    if (ts.isBinaryExpression(value) && isFallbackOperator(value.operatorToken.kind))
        return offersAName(value.left) || offersAName(value.right);
    return HUMAN_NAME.test(lastName(value) ?? '');
}

/** What a function gives back, without looking inside the functions it declares. */
function returnedBy(fn: ts.FunctionLikeDeclaration): readonly ts.Expression[] {
    const { body } = fn;
    if (!body) return [];
    if (!ts.isBlock(body)) return [body];
    const returned: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isFunctionLike(node)) return;
        if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(body, visit);
    return returned;
}

const isWrittenFunction = (node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression =>
    ts.isArrowFunction(node) || ts.isFunctionExpression(node);

/** The ids a `.join()` writes: those of a list of ids, or those its `.map()` picks. */
function idsJoined(list: ts.Expression): readonly ts.Expression[] {
    const value = bare(list);
    if (/(?:Ids|IDs|^ids)$/.test(lastName(value) ?? '')) return [value];
    if (!ts.isCallExpression(value) || !ts.isPropertyAccessExpression(value.expression)) return [];
    const { name, expression } = value.expression;
    const [callback] = value.arguments;
    if (name.text === 'map' && callback && isWrittenFunction(callback))
        return returnedBy(callback).flatMap(idsShownBy);
    return idsJoined(expression);
}

/** The ids whose value ends up in the text an expression produces. */
function idsShownBy(node: ts.Expression): readonly ts.Expression[] {
    const value = bare(node);
    const name = lastName(value);
    if (name !== null) return ID_NAME.test(name) && !isFieldError(value) ? [value] : [];
    if (ts.isBinaryExpression(value)) {
        const operator = value.operatorToken.kind;
        if (isFallbackOperator(operator) || operator === ts.SyntaxKind.PlusToken)
            return [...idsShownBy(value.left), ...idsShownBy(value.right)];
        return operator === ts.SyntaxKind.AmpersandAmpersandToken ? idsShownBy(value.right) : [];
    }
    if (ts.isConditionalExpression(value))
        return [...idsShownBy(value.whenTrue), ...idsShownBy(value.whenFalse)];
    if (ts.isTemplateExpression(value))
        return value.templateSpans.flatMap((span) => idsShownBy(span.expression));
    if (ts.isCallExpression(value)) {
        const callee = value.expression;
        if (ts.isIdentifier(callee) && callee.text === 'String' && value.arguments[0])
            return idsShownBy(value.arguments[0]);
        if (ts.isPropertyAccessExpression(callee) && SHAPERS.test(callee.name.text))
            return idsShownBy(callee.expression);
    }
    return [];
}

/** The text of a property name written as an identifier or a string. */
const keyOf = (name: ts.PropertyName | ts.JsxAttributeName): string | null =>
    ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : null;

/** Whether a column draws its own cell, so its `accessorKey` is not what is read. */
function drawsItsCell(column: ts.Node): boolean {
    if (!ts.isObjectLiteralExpression(column)) return false;
    return column.properties.some((property) => {
        const key = property.name ? keyOf(property.name) : null;
        if (key === 'cell' || key === 'widgetRenderer') return true;
        return (
            key === 'columnType' &&
            ts.isPropertyAssignment(property) &&
            property.initializer.getText() === 'ColumnType.ENTITY'
        );
    });
}

/**
 * Reads the shipped sources of the panel and returns every place that shows an id.
 *
 * @param input - `files`: the sources of the panel.
 */
export function findRawIdSites({
    files
}: {
    readonly files: readonly SourceText[];
}): readonly RawIdSite[] {
    const sites: RawIdSite[] = [];
    for (const { file, source } of files) {
        const tree = ts.createSourceFile(
            file,
            source,
            ts.ScriptTarget.Latest,
            true,
            file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
        );
        const seen = new Set<ts.Node>();
        const report = (node: ts.Node, kind: RawIdKind): void => {
            if (seen.has(node)) return;
            seen.add(node);
            sites.push({
                file,
                line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
                kind,
                text: node.getText().replace(/\s+/g, ' ').slice(0, 80)
            });
        };
        const reportShown = (node: ts.Expression, kind: RawIdKind): void => {
            for (const id of idsShownBy(node)) report(id, kind);
        };
        const readCall = (call: ts.CallExpression): void => {
            const callee = call.expression;
            if (ts.isPropertyAccessExpression(callee) && CUTTERS.test(callee.name.text)) {
                for (const id of idsShownBy(callee.expression))
                    if (ONE_ID_NAME.test(lastName(id) ?? '')) report(id, 'truncated');
            }
            const [separator] = call.arguments;
            if (
                ts.isPropertyAccessExpression(callee) &&
                callee.name.text === 'join' &&
                separator &&
                ts.isStringLiteralLike(separator) &&
                READABLE_SEPARATOR.test(separator.text)
            ) {
                for (const id of idsJoined(callee.expression)) report(id, 'joined');
            }
            const caller = lastName(callee);
            if (caller === null || !TRANSLATORS.test(caller)) return;
            for (const argument of call.arguments) {
                if (!ts.isObjectLiteralExpression(argument)) continue;
                for (const property of argument.properties) {
                    if (ts.isPropertyAssignment(property))
                        reportShown(property.initializer, 'translation-param');
                    else if (
                        ts.isShorthandPropertyAssignment(property) &&
                        ID_NAME.test(property.name.text)
                    )
                        report(property.name, 'translation-param');
                }
            }
        };
        const visit = (node: ts.Node): void => {
            if (
                ts.isBinaryExpression(node) &&
                isFallbackOperator(node.operatorToken.kind) &&
                offersAName(node.left)
            )
                reportShown(node.right, 'fallback');
            if (ts.isConditionalExpression(node) && HUMAN_NAME.test(lastName(node.whenTrue) ?? ''))
                reportShown(node.whenFalse, 'fallback');
            if (ts.isCallExpression(node)) readCall(node);
            if (
                (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) &&
                CELLS.test(keyOf(node.name) ?? '')
            ) {
                const drawer = ts.isMethodDeclaration(node) ? node : node.initializer;
                if (ts.isMethodDeclaration(drawer) || isWrittenFunction(drawer))
                    for (const value of returnedBy(drawer)) reportShown(value, 'column');
            }
            if (
                ts.isJsxExpression(node) &&
                node.expression &&
                (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
            )
                reportShown(node.expression, 'jsx-text');
            if (
                ts.isJsxAttribute(node) &&
                TEXT_PROPS.test(keyOf(node.name) ?? '') &&
                node.initializer &&
                ts.isJsxExpression(node.initializer) &&
                node.initializer.expression
            )
                reportShown(node.initializer.expression, 'text-prop');
            if (ts.isPropertyAssignment(node) && TEXT_PROPS.test(keyOf(node.name) ?? ''))
                reportShown(node.initializer, 'text-prop');
            if (
                ts.isPropertyAssignment(node) &&
                keyOf(node.name) === 'accessorKey' &&
                ts.isStringLiteralLike(node.initializer) &&
                ONE_ID_NAME.test(node.initializer.text) &&
                !drawsItsCell(node.parent)
            )
                report(node.initializer, 'column');
            ts.forEachChild(node, visit);
        };
        visit(tree);
    }
    return sites;
}

/** A JSON line whose value (not its key) says "UUID". */
const UUID_VALUE = /^\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*?(?<![A-Za-z])UUIDs?(?![A-Za-z])/i;

/**
 * Returns the Spanish panel texts that say "UUID" to the reader.
 *
 * @param input - `files`: the `admin-*.json` files of the Spanish catalog.
 */
export function findUuidCopy({
    files
}: {
    readonly files: readonly SourceText[];
}): readonly RawIdSite[] {
    return files.flatMap(({ file, source }) =>
        source.split('\n').flatMap((line, index) =>
            UUID_VALUE.test(line)
                ? [
                      {
                          file,
                          line: index + 1,
                          kind: 'uuid-copy' as const,
                          text: line.trim().slice(0, 80)
                      }
                  ]
                : []
        )
    );
}
