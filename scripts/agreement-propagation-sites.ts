/**
 * @file agreement-propagation-sites.ts
 * @description Finds, in ONE parsed file, the writes of a subscription's state and the selectors
 * by class that `check-agreement-propagation-coverage` (HOS-3594) asks a decision for. What it
 * finds and what it misses is listed in the header of that guard.
 */
import ts from 'typescript';
import {
    lastName,
    lineOf,
    localNames,
    nodesOf,
    ownerOf,
    propertyName,
    symbolOf,
    unwrap
} from './agreement-guard-scan.js';

/** The name `@repo/db` exports the table by. */
export const TABLE = new Set(['subscriptions']);
const STATE_COLUMNS = new Set(['status', 'serviceEndsAt', 'service_ends_at']);
const EQUALITY = new Set([
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken
]);
const SQL_CLASS =
    /\bclass"?(?:::\w+)?\s*(?:(?:=|<>|!=)\s*(?:'|\$\{|any\b)|(?:not\s+)?in\s*\(|(?:not\s+)?i?like\b|is\s+(?:not\s+)?distinct\s+from\b)|'(?:PRINCIPAL|COMPLEMENTO|ACUERDO|LAPIDA)'\s*(?:=|<>|!=)\s*[\w."]*\bclass\b/i;
const SQL_WORDS = /\b(?:select|from|where|and|or|join|case)\b/i;
const SQL_UPDATE =
    /\bupdate\s+(?:only\s+)?(?:(?:"?public"?\.)?"?subscription"?|\$\{([^}]*)\})\s[\s\S]*?\bset\b/gi;
const SQL_SET_END = /\b(?:where|returning|from)\b/i;
const SQL_STATE = /"?\b(?:status|service_ends_at)\b"?\s*=/i;

/** One place that writes or selects. */
export interface Site {
    readonly file: string;
    readonly line: number;
    readonly symbol: string;
}

/** Literal text of a string or template, with each `${expression}` kept as written. */
function sqlText(node: ts.Node): string | undefined {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    return ts.isTemplateExpression(node) ? node.getText() : undefined;
}

/** Whether an object literal may set a state column; anything unreadable counts as yes. */
function touchesState(node: ts.Expression): boolean {
    const value = unwrap(node);
    if (ts.isConditionalExpression(value))
        return touchesState(value.whenTrue) || touchesState(value.whenFalse);
    if (!ts.isObjectLiteralExpression(value)) return true;
    return value.properties.some((property) => {
        if (ts.isSpreadAssignment(property)) return touchesState(property.expression);
        const name = propertyName(property.name);
        return name === undefined || STATE_COLUMNS.has(name);
    });
}

/** The object fields that hold the table: `const tables = { rows: subscriptions }`. */
function tableFields(sf: ts.SourceFile, tables: ReadonlySet<string>): readonly string[] {
    return [...nodesOf(sf)].flatMap((node) => {
        if (!ts.isPropertyAssignment(node) || !tables.has(lastName(node.initializer) ?? ''))
            return [];
        return propertyName(node.name) ?? [];
    });
}

/** Whether `node` is `.<method>(table)` on the subscription table. */
function isTableCall(node: ts.Node, method: string, tables: ReadonlySet<string>): boolean {
    if (!ts.isCallExpression(node) || lastName(node.expression) !== method) return false;
    const [table] = node.arguments;
    const names = (value: ts.Expression): boolean => {
        const chosen = unwrap(value);
        if (ts.isConditionalExpression(chosen))
            return names(chosen.whenTrue) || names(chosen.whenFalse);
        return tables.has(lastName(chosen) ?? '');
    };
    return !!table && names(table);
}

/** Whether a call starts, further down its chain, with `.insert(subscriptions)`. */
function chainInserts(node: ts.CallExpression, tables: ReadonlySet<string>): boolean {
    let current: ts.Expression | undefined = node;
    while (current) {
        if (isTableCall(current, 'insert', tables)) return true;
        current = ts.isCallExpression(current) ? ownerOf(current.expression) : undefined;
    }
    return false;
}

/** Whether a node writes `status` or `service_ends_at` of a subscription. */
function isWrite(node: ts.Node, tables: ReadonlySet<string>): boolean {
    if (isTableCall(node, 'update', tables)) {
        const access = node.parent;
        const call = access?.parent;
        const isSet =
            ts.isPropertyAccessExpression(access) &&
            access.name.text === 'set' &&
            ts.isCallExpression(call) &&
            call.expression === access;
        return !isSet || !call.arguments[0] || touchesState(call.arguments[0]);
    }
    if (
        ts.isCallExpression(node) &&
        lastName(node.expression) === 'onConflictDoUpdate' &&
        chainInserts(node, tables)
    ) {
        const config = node.arguments[0] && unwrap(node.arguments[0]);
        if (!config || !ts.isObjectLiteralExpression(config)) return true;
        const set = config.properties.find((p) => propertyName(p.name) === 'set');
        return !set || !ts.isPropertyAssignment(set) || touchesState(set.initializer);
    }
    const text = sqlText(node);
    if (text === undefined) return false;
    return [...text.matchAll(SQL_UPDATE)].some((match) => {
        const table = match[1]?.split('.').at(-1)?.trim();
        if (table !== undefined && !tables.has(table)) return false;
        const rest = text.slice((match.index ?? 0) + match[0].length);
        return SQL_STATE.test(rest.slice(0, rest.search(SQL_SET_END) >>> 0));
    });
}

/** Names bound in a file to the literal `'PRINCIPAL'`. */
function principalConstants(sf: ts.SourceFile): ReadonlySet<string> {
    const names = new Set<string>();
    for (const node of nodesOf(sf))
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const value = unwrap(node.initializer);
            if (ts.isStringLiteralLike(value) && value.text === 'PRINCIPAL')
                names.add(node.name.text);
        }
    return names;
}

/** Whether a call is told to read the column by its name: `read({ row, column: 'class' })`. */
function readsClassByName(node: ts.Expression): boolean {
    const call = unwrap(node);
    if (!ts.isCallExpression(call)) return false;
    const isName = (value: ts.Expression) =>
        ts.isStringLiteralLike(value) && value.text === 'class';
    return call.arguments.some(
        (argument) =>
            isName(argument) ||
            (ts.isObjectLiteralExpression(argument) &&
                argument.properties.some(
                    (property) => ts.isPropertyAssignment(property) && isName(property.initializer)
                ))
    );
}

/** The names a file gives to the value of a class, its own `class` included. */
function classNames(sf: ts.SourceFile): ReadonlySet<string> {
    const names = new Set(['class']);
    for (const node of nodesOf(sf))
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.initializer &&
            readsClassByName(node.initializer)
        )
            names.add(node.name.text);
    return localNames({ sf, names });
}

/** The outermost named function around a node. */
const outermostOf = (node: ts.Node) => symbolOf(node).split('.')[0] ?? '';

/** Per outermost function, the fields it fills with a class: `select({ kind: t.class })`. */
function renamedFields(
    sf: ts.SourceFile,
    classes: ReadonlySet<string>
): ReadonlyMap<string, ReadonlySet<string>> {
    const fields = new Map<string, Set<string>>();
    for (const node of nodesOf(sf)) {
        if (!ts.isPropertyAssignment(node) || !classes.has(lastName(node.initializer) ?? ''))
            continue;
        const name = propertyName(node.name);
        const symbol = outermostOf(node);
        if (name === undefined || symbol === '<module>') continue;
        fields.set(symbol, (fields.get(symbol) ?? new Set<string>()).add(name));
    }
    return fields;
}

/** Whether a node sits in the argument of `db.query.subscriptions.findMany(…)` or `findFirst`. */
function inRelationalQuery(node: ts.Node, tables: ReadonlySet<string>): boolean {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (!ts.isCallExpression(parent)) continue;
        const method = lastName(parent.expression);
        if (method !== 'findMany' && method !== 'findFirst') continue;
        const table = ownerOf(parent.expression);
        const query = table && ownerOf(table);
        return !!query && lastName(query) === 'query' && tables.has(lastName(table) ?? '');
    }
    return false;
}

/** Whether a node decides something by class. */
function selectorTest(sf: ts.SourceFile, tables: ReadonlySet<string>): (n: ts.Node) => boolean {
    const constants = principalConstants(sf);
    const classes = classNames(sf);
    const fields = renamedFields(sf, classes);
    const isPrincipal = (node: ts.Expression): boolean => {
        const value = unwrap(node);
        return ts.isStringLiteralLike(value)
            ? value.text === 'PRINCIPAL'
            : ts.isIdentifier(value) && constants.has(value.text);
    };
    const isClass = (node: ts.Expression): boolean => {
        const name = lastName(node);
        if (name === undefined) return readsClassByName(node);
        return classes.has(name) || fields.get(outermostOf(node))?.has(name) === true;
    };
    return (node) => {
        if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
            const owner = ownerOf(node);
            // `rules[row.class]` decides by class as a `switch` does.
            if (ts.isElementAccessExpression(node) && isClass(node.argumentExpression)) return true;
            if (lastName(node) !== 'class' || !owner) return false;
            if (!tables.has(lastName(owner) ?? '')) return inRelationalQuery(node, tables);
            return !(ts.isPropertyAssignment(node.parent) && node.parent.initializer === node);
        }
        // `const { class: kind } = subscriptions` takes the column itself, wherever it goes next.
        if (ts.isBindingElement(node)) {
            const holder = node.parent.parent;
            return (
                propertyName(node.propertyName ?? (node.name as ts.PropertyName)) === 'class' &&
                ts.isVariableDeclaration(holder) &&
                !!holder.initializer &&
                tables.has(lastName(holder.initializer) ?? '')
            );
        }
        if (ts.isPropertyAssignment(node))
            return (
                propertyName(node.name) === 'class' &&
                node.initializer.kind !== ts.SyntaxKind.TrueKeyword &&
                node.initializer.kind !== ts.SyntaxKind.FalseKeyword &&
                inRelationalQuery(node, tables)
            );
        if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind))
            return (
                (isClass(node.left) && isPrincipal(node.right)) ||
                (isClass(node.right) && isPrincipal(node.left))
            );
        if (ts.isSwitchStatement(node))
            return (
                isClass(node.expression) &&
                node.caseBlock.clauses.some((c) => ts.isCaseClause(c) && isPrincipal(c.expression))
            );
        if (ts.isCallExpression(node)) {
            const method = lastName(node.expression);
            const [value] = node.arguments;
            return (method === 'includes' || method === 'has') && !!value && isClass(value);
        }
        const text = sqlText(node);
        return text !== undefined && SQL_CLASS.test(text) && SQL_WORDS.test(text);
    };
}

/** Every write and every class selector of a parsed file. */
export function inspectSource({
    sf,
    tables = TABLE
}: {
    readonly sf: ts.SourceFile;
    readonly tables?: ReadonlySet<string>;
}): { readonly writers: readonly Site[]; readonly selectors: readonly Site[] } {
    const local = localNames({ sf, names: tables, wrappers: ['alias', 'aliasedTable'] });
    const written = new Set([...local, ...tableFields(sf, local)]);
    const isSelector = selectorTest(sf, local);
    const writers: Site[] = [];
    const selectors: Site[] = [];
    for (const node of nodesOf(sf)) {
        const site = () => ({ file: sf.fileName, line: lineOf(node), symbol: symbolOf(node) });
        if (isWrite(node, written)) writers.push(site());
        if (isSelector(node)) selectors.push(site());
    }
    return { writers, selectors };
}
