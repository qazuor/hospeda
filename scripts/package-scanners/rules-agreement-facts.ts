/**
 * @file rules-agreement-facts.ts
 * @description The scanner of `check:package-scanners` that keeps an agreement child out of the
 * billing facts (HOS-3547, D23): only the payer of an agreement reports to analytics.
 *
 * It reads the TypeScript AST of every file under `services/billing` and looks at each emission
 * site: a call to `emitBillingFact` or `buildSuspendedFact` (by name, by import alias or through a
 * namespace) and a direct `.emit(` on a receiver named `billingFacts` or `sink`. A site passes when:
 * - it is `buildSuspendedFact` itself (the skip lives in that builder);
 * - it emits the variable its own scope got from `buildSuspendedFact`; or
 * - its enclosing function reads the answer of `isAgreementChild`.
 *
 * Every other `emitBillingFact` must be counted, with its reason, in
 * {@link AGREEMENT_FACT_ALLOWLIST}: one more site in a listed file fails, and so does an entry with
 * fewer sites than it declares. A direct sink `.emit` always fails. The literal
 * `subscriptionClass: 'ACUERDO'` proves nothing about the row, so it does not exempt a site.
 *
 * What it does NOT see (a static guard against an oversight, not against a deliberate evasion):
 * - a sink kept under another name (`const s = ports.billingFacts; s.emit(…)`);
 * - the emitter or the skip kept in a variable or re-exported under another name
 *   (`const send = emitBillingFact; send(…)`);
 * - whether the `isAgreementChild` of the function guards that site: it only sees that the answer
 *   is used somewhere in the same function, not the data flow;
 * - whether an allowlisted site still reads what its reason says.
 */

import ts from 'typescript';
import type { ScannerRule } from './core.js';

const BILLING = 'packages/service-core/src/services/billing';

/** How many sites of a file may emit without an agreement-child skip, and why they can. */
const AGREEMENT_FACT_ALLOWLIST: Readonly<
    Record<string, { readonly sites: number; readonly reason: string }>
> = {
    'payment/credit-payment.service.ts': {
        sites: 1,
        reason: 'payments hang from the payer; a child has none'
    },
    'payment/record-charge-fact.service.ts': {
        sites: 1,
        reason: 'payments hang from the payer; a child has none'
    },
    'addon/addon-fact-emit.ts': { sites: 1, reason: 'add-on rows only, never an agreement child' },
    'agreement/activate-agreement-payer.ts': { sites: 1, reason: 'reads the payer row only' },
    'agreement/end-agreement.service.ts': {
        sites: 1,
        reason: 'S52 writes the ACUERDO payer fact only'
    },
    'subscription/end-scheduled-services.service.ts': {
        sites: 1,
        reason: 'endAgreementService reads the payer row only'
    }
};

const HELPERS = ['emitBillingFact', 'buildSuspendedFact', 'isAgreementChild'] as const;
type Helper = (typeof HELPERS)[number];

/** The helper each local name is bound to: its own name plus any import alias. */
type HelperNames = ReadonlyMap<string, Helper>;

function helperNames(sf: ts.SourceFile): HelperNames {
    const names = new Map<string, Helper>(HELPERS.map((helper) => [helper, helper]));
    for (const statement of sf.statements) {
        if (!ts.isImportDeclaration(statement)) continue;
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) continue;
        for (const { name, propertyName } of bindings.elements) {
            const helper = HELPERS.find((candidate) => candidate === propertyName?.text);
            if (helper) names.set(name.text, helper);
        }
    }
    return names;
}

/** The name an expression ends in: `x`, `a.x` or `a['x']`. */
function lastName(node: ts.Expression): string | undefined {
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
        return node.argumentExpression.text;
    return undefined;
}

/** The helper a call names, directly, by alias or through a namespace. */
function calledHelper(call: ts.CallExpression, names: HelperNames): Helper | undefined {
    const name = lastName(call.expression);
    if (name === undefined) return undefined;
    // An alias is a local name; a member keeps the exported one.
    return ts.isIdentifier(call.expression)
        ? names.get(name)
        : HELPERS.find((helper) => helper === name);
}

/** Whether the call is `.emit(` on a receiver named like the billing fact sink. */
function isSinkEmit({ expression }: ts.CallExpression): boolean {
    if (!ts.isPropertyAccessExpression(expression) && !ts.isElementAccessExpression(expression))
        return false;
    const receiver = lastName(expression.expression);
    return lastName(expression) === 'emit' && (receiver === 'billingFacts' || receiver === 'sink');
}

/** Every node under `root`, itself included; `skip` prunes a subtree. */
function* nodesOf(root: ts.Node, skip?: (node: ts.Node) => boolean): Generator<ts.Node> {
    yield root;
    const children: ts.Node[] = [];
    ts.forEachChild(root, (child) => void children.push(child));
    for (const child of children) if (!skip?.(child)) yield* nodesOf(child, skip);
}

/** The nearest enclosing function, or the source file for a module-level node. */
function owner(node: ts.Node): ts.Node {
    let parent = node.parent;
    while (parent && !ts.isFunctionLike(parent) && !ts.isSourceFile(parent)) parent = parent.parent;
    return parent ?? node.getSourceFile();
}

/** Whether the scope itself, not a function nested in it, uses the answer of `isAgreementChild`. */
function usesAgreementChildSkip(scope: ts.Node, names: HelperNames): boolean {
    for (const node of nodesOf(scope, ts.isFunctionLike))
        if (
            ts.isCallExpression(node) &&
            calledHelper(node, names) === 'isAgreementChild' &&
            !ts.isExpressionStatement(node.parent) &&
            !ts.isVoidExpression(node.parent)
        )
            return true;
    return false;
}

/** The value of the `fact` property of an `emitBillingFact` call, when it is a plain variable. */
function factVariable(call: ts.CallExpression): ts.Identifier | undefined {
    const [argument] = call.arguments;
    if (!argument || !ts.isObjectLiteralExpression(argument)) return undefined;
    for (const property of argument.properties) {
        if (ts.isShorthandPropertyAssignment(property) && property.name.text === 'fact')
            return property.name;
        if (
            ts.isPropertyAssignment(property) &&
            ts.isIdentifier(property.name) &&
            property.name.text === 'fact' &&
            ts.isIdentifier(property.initializer)
        )
            return property.initializer;
    }
    return undefined;
}

/** Whether every declaration of the emitted variable, in the site's own scope, is a built fact. */
function emitsBuiltFact(call: ts.CallExpression, names: HelperNames): boolean {
    const variable = factVariable(call);
    if (!variable) return false;
    const declared: boolean[] = [];
    for (const node of nodesOf(owner(call), ts.isFunctionLike)) {
        if (!ts.isVariableDeclaration(node) && !ts.isParameter(node)) continue;
        if (!ts.isIdentifier(node.name) || node.name.text !== variable.text) continue;
        const value = node.initializer;
        declared.push(
            ts.isVariableDeclaration(node) &&
                value !== undefined &&
                ts.isCallExpression(value) &&
                calledHelper(value, names) === 'buildSuspendedFact'
        );
    }
    return declared.length > 0 && declared.every(Boolean);
}

/** See the file header. */
export const agreementChildEmitsNoFact: ScannerRule = {
    id: 'agreement-child-emits-no-fact',
    origin: 'packages/service-core/test/services/billing/facts/agreement-child-emits-no-fact.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        for (const file of tree.walk({ dir: BILLING })) {
            if (!file.endsWith('.ts')) continue;
            const name = file.slice(BILLING.length + 1);
            if (name === 'facts/billing-fact-sink.ts') continue; // the sink itself, not an emitter
            const sf = ts.createSourceFile(file, tree.read(file), ts.ScriptTarget.Latest, true);
            const names = helperNames(sf);
            const at = (call: ts.CallExpression) =>
                `${file}:${sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1}`;
            const unskipped: ts.CallExpression[] = [];
            for (const node of nodesOf(sf)) {
                if (!ts.isCallExpression(node)) continue;
                if (isSinkEmit(node))
                    out.push(`${at(node)}: emits on the billing fact sink without emitBillingFact`);
                else if (
                    calledHelper(node, names) === 'emitBillingFact' &&
                    !emitsBuiltFact(node, names) &&
                    !usesAgreementChildSkip(owner(node), names)
                )
                    unskipped.push(node);
            }
            const allowed = AGREEMENT_FACT_ALLOWLIST[name];
            if (!allowed)
                for (const call of unskipped)
                    out.push(`${at(call)}: emits a billing fact without an agreement-child skip`);
            else if (unskipped.length !== allowed.sites)
                out.push(
                    `${file}: ${unskipped.length} billing fact sites without an agreement-child skip, the allowlist declares ${allowed.sites} (${allowed.reason})`
                );
        }
        // A listed file that moved would leave its entry behind: reading it throws.
        for (const name of Object.keys(AGREEMENT_FACT_ALLOWLIST)) tree.read(`${BILLING}/${name}`);
        return out;
    }
};
