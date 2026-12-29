/**
 * Reads, inside one file, the keys of the object a call receives: a literal, a `const` that holds
 * one, a conditional, and the spreads of any of them. Shared by `check-unit-derived-writers.ts`
 * (HOS-4478) and `check-unit-status-writers.ts` (HOS-4480). Their headers list what it cannot see.
 */
import ts from 'typescript';
import { unwrap } from './accommodation-media-receiver';

/** How many names may stand between a use and its literal. Stops a cycle. */
const MAX_DEPTH = 8;

/** One key of an object. */
export type ObjectKey = {
    readonly name: string;
    /** Its value, without casts. Absent in a shorthand or a method. */
    readonly value: ts.Expression | undefined;
};

/** The keys that could be read, and whether that is the whole object. */
export type ObjectKeys = { readonly keys: readonly ObjectKey[]; readonly readable: boolean };

const UNREADABLE: ObjectKeys = { keys: [], readable: false };

const merge = (parts: readonly ObjectKeys[]): ObjectKeys => ({
    keys: parts.flatMap(({ keys }) => keys),
    readable: parts.every(({ readable }) => readable)
});

/**
 * Reads the constants of a file and returns the reader of its objects.
 *
 * @param args.sourceFile - The parsed file, with parent pointers
 * @returns The reader
 */
export function createObjectReader({ sourceFile }: { readonly sourceFile: ts.SourceFile }): {
    readonly read: (expression: ts.Expression) => ObjectKeys;
} {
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

    function read(expression: ts.Expression, depth: number): ObjectKeys {
        if (depth > MAX_DEPTH) return UNREADABLE;
        const node = unwrap(expression);
        if (ts.isConditionalExpression(node)) {
            return merge([read(node.whenTrue, depth + 1), read(node.whenFalse, depth + 1)]);
        }
        if (ts.isIdentifier(node)) {
            const values = constants.get(node.text);
            return values ? merge(values.map((value) => read(value, depth + 1))) : UNREADABLE;
        }
        if (!ts.isObjectLiteralExpression(node)) return UNREADABLE;
        return merge(
            node.properties.map((property) => {
                if (ts.isSpreadAssignment(property)) return read(property.expression, depth + 1);
                const { name } = property;
                if (!name || !(ts.isIdentifier(name) || ts.isStringLiteralLike(name))) {
                    return UNREADABLE;
                }
                const value = ts.isPropertyAssignment(property)
                    ? unwrap(property.initializer)
                    : undefined;
                return { keys: [{ name: name.text, value }], readable: true };
            })
        );
    }

    return { read: (expression) => read(expression, 0) };
}
