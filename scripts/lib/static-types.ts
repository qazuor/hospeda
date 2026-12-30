/**
 * What the TypeScript checker knows of a name or an expression, for the string reader of
 * `static-strings.ts` (HOS-3966).
 */
import ts from 'typescript';

/** What the type of an expression lets through. */
export interface AllowedValues {
    /** `undefined` or `null`. */
    readonly absent: boolean;
    /** A boolean or a number, which can be there and still count as false. */
    readonly maybeFalse: boolean;
}

/** Answers questions about names and types over one program. */
export function createTypeReader({ checker }: { readonly checker: ts.TypeChecker }) {
    const reassigned = new Map<ts.VariableDeclaration, boolean>();
    let unique = 0;

    /** The symbol of a name in its own file, before following an import. */
    function localSymbolOf(node: ts.Node): ts.Symbol | undefined {
        return node.parent && ts.isShorthandPropertyAssignment(node.parent)
            ? checker.getShorthandAssignmentValueSymbol(node.parent)
            : checker.getSymbolAtLocation(node);
    }

    /** The symbol a name stands for, through imports and `{ shorthand }`. */
    function symbolOf(node: ts.Node): ts.Symbol | undefined {
        const symbol = localSymbolOf(node);
        return symbol && symbol.flags & ts.SymbolFlags.Alias
            ? checker.getAliasedSymbol(symbol)
            : symbol;
    }

    /** Whether a name is imported from outside the program: a package, never a panel file. */
    function isFromPackage(node: ts.Node): boolean {
        const symbol = localSymbolOf(node);
        return (
            symbol !== undefined &&
            (symbol.flags & ts.SymbolFlags.Alias) !== 0 &&
            !checker.getAliasedSymbol(symbol).declarations?.length
        );
    }

    /** Whether a variable, or a property of the object it holds, is written after it is made. */
    function isReassigned(declaration: ts.VariableDeclaration): boolean {
        const known = reassigned.get(declaration);
        if (known !== undefined) return known;
        const symbol = checker.getSymbolAtLocation(declaration.name);
        let found = false;
        const visit = (node: ts.Node): void => {
            if (found) return;
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
                node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
            ) {
                let target: ts.Node = node.left;
                while (
                    ts.isPropertyAccessExpression(target) ||
                    ts.isElementAccessExpression(target)
                )
                    target = target.expression;
                found = ts.isIdentifier(target) && checker.getSymbolAtLocation(target) === symbol;
            }
            ts.forEachChild(node, visit);
        };
        visit(declaration.getSourceFile());
        reassigned.set(declaration, found);
        return found;
    }

    /** Names an expression in `facts`. One that can change between two reads is never shared. */
    function factKey(node: ts.Node): string {
        let stable = true;
        const visit = (child: ts.Node): void => {
            if (ts.isCallExpression(child) || ts.isNewExpression(child)) stable = false;
            if (ts.isIdentifier(child)) {
                const declaration = checker.getSymbolAtLocation(child)?.valueDeclaration;
                if (
                    declaration &&
                    ts.isVariableDeclaration(declaration) &&
                    isReassigned(declaration)
                )
                    stable = false;
            }
            ts.forEachChild(child, visit);
        };
        visit(node);
        if (!stable) return `#${unique++}`;
        let root = node;
        while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root))
            root = root.expression;
        const declared = symbolOf(root)?.valueDeclaration?.pos ?? '';
        return `${node.getSourceFile().fileName}:${declared}:${node.getText()}`;
    }

    /** What a type allows; null when it says nothing (`any`). */
    function allowed(type: ts.Type): AllowedValues | null {
        const members = type.isUnion() ? type.types : [type];
        if (members.some(({ flags }) => flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
            return null;
        const empty = ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;
        return {
            absent: members.some(({ flags }) => (flags & empty) !== 0),
            maybeFalse: members.some(
                ({ flags }) => (flags & (ts.TypeFlags.BooleanLike | ts.TypeFlags.NumberLike)) !== 0
            )
        };
    }

    /** The texts a type names, `null` for `undefined`; null when it is wider than that. */
    function literalTexts(type: ts.Type): readonly (string | null)[] | null {
        const texts: (string | null)[] = [];
        for (const member of type.isUnion() ? type.types : [type]) {
            if (member.isStringLiteral()) texts.push(member.value);
            else if (member.flags & ts.TypeFlags.Undefined) texts.push(null);
            else return null;
        }
        return texts.some((text) => text !== null) ? texts : null;
    }

    return { allowed, factKey, isFromPackage, isReassigned, literalTexts, symbolOf };
}

/** See {@link createTypeReader}. */
export type TypeReader = ReturnType<typeof createTypeReader>;
