/**
 * Tells, inside one file, whether an expression is `AccommodationMediaModel` or the
 * `accommodation_media` table. Used by `check-accommodation-media-owner.ts` (HOS-4023), whose
 * header lists what this resolution cannot see.
 */
import ts from 'typescript';

const MODEL_CLASS = 'AccommodationMediaModel';
const MODEL_INSTANCE = 'accommodationMediaModel';
const TABLE = 'accommodationMedia';
/** Only this model has a method of this name, so the name is enough. */
const EXCLUSIVE_METHOD = 'findByAccommodations';
/** How many names may stand between a receiver and its `new`. Stops a cycle of aliases. */
const MAX_DEPTH = 8;

/** What the guard asks about an expression. */
export type ModelResolver = {
    /** True when the receiver of `method` is the media model. */
    readonly isModel: (args: { readonly node: ts.Expression; readonly method: string }) => boolean;
    /** True when the expression is the `accommodationMedia` table. */
    readonly isTable: (node: ts.Expression) => boolean;
};

/** Removes parentheses, casts, `satisfies`, `!` and `await` around an expression. */
export function unwrap(node: ts.Expression): ts.Expression {
    let current = node;
    while (
        ts.isParenthesizedExpression(current) ||
        ts.isAsExpression(current) ||
        ts.isNonNullExpression(current) ||
        ts.isSatisfiesExpression(current) ||
        ts.isAwaitExpression(current)
    ) {
        current = current.expression;
    }
    return current;
}

/** `_accommodationMediaModel` and `accommodationMediaModel` are the same name. */
function looksLikeModel(name: string): boolean {
    return name.replace(/^[_#]+/, '').toLowerCase() === MODEL_INSTANCE.toLowerCase();
}

/**
 * Reads the imports and declarations of a file and returns the questions the guard asks.
 *
 * @param args.sourceFile - The parsed file, with parent pointers
 * @returns The resolver of that file
 */
export function createModelResolver(args: { readonly sourceFile: ts.SourceFile }): ModelResolver {
    const { sourceFile } = args;
    const classes = new Set([MODEL_CLASS]);
    const instances = new Set([MODEL_INSTANCE]);
    const tables = new Set([TABLE]);
    /** Every declaration of a name in the file: variables, parameters and class members. */
    const declared = new Map<string, { type?: ts.TypeNode; value?: ts.Expression }[]>();
    const types = new Map<string, ts.Node>();

    function declare(name: ts.Node, type?: ts.TypeNode, value?: ts.Expression): void {
        if (!ts.isIdentifier(name) && !ts.isPrivateIdentifier(name)) return;
        declared.set(name.text, [...(declared.get(name.text) ?? []), { type, value }]);
    }

    function collect(node: ts.Node): void {
        if (ts.isImportSpecifier(node)) {
            const original = (node.propertyName ?? node.name).text;
            if (original === MODEL_CLASS) classes.add(node.name.text);
            if (original === MODEL_INSTANCE) instances.add(node.name.text);
            if (original === TABLE) tables.add(node.name.text);
        } else if (
            ts.isVariableDeclaration(node) ||
            ts.isParameter(node) ||
            ts.isPropertyDeclaration(node)
        ) {
            declare(node.name, node.type, node.initializer);
        } else if (ts.isGetAccessor(node)) {
            declare(node.name, node.type);
        } else if (ts.isPropertySignature(node)) {
            declare(node.name, node.type);
        } else if (ts.isTypeAliasDeclaration(node)) {
            types.set(node.name.text, node.type);
        } else if (ts.isInterfaceDeclaration(node)) {
            types.set(node.name.text, node);
        }
        ts.forEachChild(node, collect);
    }
    collect(sourceFile);

    /** True when the type names the model class, directly or through a type of this file. */
    function typeIsModel(type: ts.Node | undefined, depth: number): boolean {
        if (!type || depth > MAX_DEPTH) return false;
        if (ts.isTypeReferenceNode(type)) {
            const name = ts.isIdentifier(type.typeName)
                ? type.typeName.text
                : type.typeName.right.text;
            if (classes.has(name)) return true;
            // Pick<AccommodationMediaModel, ...>, Readonly<...>, Partial<...>
            if (type.typeArguments?.some((argument) => typeIsModel(argument, depth + 1)))
                return true;
            const local = types.get(name);
            return local && !ts.isInterfaceDeclaration(local)
                ? typeIsModel(local, depth + 1)
                : false;
        }
        if (ts.isTypeQueryNode(type)) {
            return ts.isIdentifier(type.exprName) && instances.has(type.exprName.text);
        }
        if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type)) {
            return type.types.some((member) => typeIsModel(member, depth + 1));
        }
        return ts.isParenthesizedTypeNode(type) ? typeIsModel(type.type, depth + 1) : false;
    }

    function nameIsModel(name: string, depth: number): boolean {
        if (instances.has(name) || looksLikeModel(name)) return true;
        return (declared.get(name) ?? []).some(
            ({ type, value }) =>
                typeIsModel(type, depth + 1) || (value ? valueIsModel(value, depth + 1) : false)
        );
    }

    function valueIsModel(expression: ts.Expression, depth: number): boolean {
        if (depth > MAX_DEPTH) return false;
        const node = unwrap(expression);
        if (ts.isNewExpression(node)) {
            const target = unwrap(node.expression);
            if (ts.isIdentifier(target)) return classes.has(target.text);
            return ts.isPropertyAccessExpression(target) && target.name.text === MODEL_CLASS;
        }
        if (ts.isIdentifier(node)) return nameIsModel(node.text, depth);
        if (ts.isPropertyAccessExpression(node)) return nameIsModel(node.name.text, depth);
        if (ts.isConditionalExpression(node)) {
            return (
                valueIsModel(node.whenTrue, depth + 1) || valueIsModel(node.whenFalse, depth + 1)
            );
        }
        if (
            ts.isBinaryExpression(node) &&
            (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
                node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
        ) {
            return valueIsModel(node.left, depth + 1) || valueIsModel(node.right, depth + 1);
        }
        return false;
    }

    return {
        isModel: ({ node, method }) => method === EXCLUSIVE_METHOD || valueIsModel(node, 0),
        isTable: (expression) => {
            const node = unwrap(expression);
            if (ts.isIdentifier(node)) return tables.has(node.text);
            return ts.isPropertyAccessExpression(node) && node.name.text === TABLE;
        }
    };
}
