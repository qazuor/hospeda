/**
 * @file check-agreement-children-never-call-provider.ts
 * @description GUARD (HOS-3603, AC-6.5): the payment provider is never called with the id of an
 * agreement child. A child holds no `provider_link`: the trigger `trg_agreement_provider_link`
 * (`packages/db/src/migrations/extras/073-subscription-agreement-shape.trigger.sql`) rejects it,
 * and a MANUAL payer's too. So a provider id read from `provider_link` can never be theirs, and
 * this guard asks that every id handed to the provider be one of those, or an id the provider
 * itself gave us.
 *
 * ## What it proves
 *
 * 1. Every use of a `PaymentProvider` method, reads included and `decodeNotice` apart, passes an
 *    `authorizationId`, `chargeId` or `paymentPageId` that comes from a PROVIDER-SIDE NAME
 *    ({@link PROVIDER_ID_NAMES}): a property or parameter with that name. A `const` is followed
 *    to its initializer inside its file.
 * 2. In all of `apps/api/src` and `packages/<name>/src` but `packages/payments`, every object that
 *    FILLS an `authorizationId`, `chargeId` or `paymentPageId` takes the value from a provider-side
 *    name. This is what keeps a wrapper honest: `cancelOurAuthorization({ authorizationId: child.id })`
 *    fails at the caller, whatever the wrapper is called. In the billing folders ({@link BILLING_CODE})
 *    what fills a `providerId` or a `providerFactId` is checked too. A fixed string, a boolean and a
 *    schema (`z.…`, `SomethingSchema`) fill no id.
 * 3. Whatever is neither is in `scripts/guards/agreement-provider-call-inventory.json`, with how
 *    many sites its function holds and why no child reaches it. An entry that no longer matches
 *    the code fails, and so does one more site in the same function.
 *
 * A use is found by what it does, not by one spelling: `x.provider.cancel(…)`, a copy of the
 * provider under another name, a parameter or class field typed `PaymentProvider`, private or not,
 * a destructured or uncalled method, `provider['cancel']`, `provider[method]`, and, on a receiver
 * of any name, a method name only the provider has or a call that carries one of the three keys.
 *
 * ## What it does NOT see, so a green run is not read as more
 *
 * - TYPES. It reads one file at a time. A provider passed under another name to a function that
 *   does not type it, and used there as `gateway.pause(input)`, is not seen.
 * - A value that LIES about its name: a parameter called `authorizationId` filled by position
 *   (`cancelIt(child.id)`), a spread, a computed key, or an assignment after the declaration.
 * - A `providerId` or `providerFactId` filled with a child's id OUTSIDE the billing folders
 *   (`{ providerId: child.id }`), nor a call that then takes it from there by that name. Outside
 *   billing `providerId` names a login, an AI, a photo or a trades provider.
 * - A direct HTTP call to Mercado Pago (`fetch('https://api.mercadopago.com/…')`). No guard covers
 *   it: `check-sdk-outside-adapter` (G12) only forbids importing the SDK outside the adapter. There
 *   is none today outside `packages/payments`.
 * - `packages/payments` itself, tests, and `packages/db/src/{schemas,migrations}`.
 * - That the provider id belongs to the subscription the act is about: a payer's id used in an
 *   act on another row passes.
 * - Searches by reference and creations carry no provider id. They are inventoried, and it is the
 *   reason written there, not this guard, that says no child reaches them.
 * - The database: that the trigger is installed is proved by the shape tests of HOS-3522, and the
 *   behaviour by `agreement-children-never-call-provider.test.ts` in service-core.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { z } from 'zod';
import {
    lastName,
    lineOf,
    localNames,
    nodesOf,
    ownerOf,
    parseSource,
    propertyName,
    symbolOf,
    unwrap
} from './agreement-guard-scan.js';
import { listProductionFiles } from './succession-writers-scan.js';

/** Fewer files than this means the scan is broken, not that the tree is clean. */
export const MIN_SCANNED_FILES = 3000;

/** Where the inventory lives, relative to the repository root. */
export const INVENTORY_PATH = 'scripts/guards/agreement-provider-call-inventory.json';

/** The provider's own package: its adapter and its fake implement the interface. */
const PROVIDER_PACKAGE = 'packages/payments/';

/** Every method of `PaymentProvider` that names a resource; `decodeNotice` only parses a body. */
export const PROVIDER_METHODS: ReadonlySet<string> = new Set([
    'authorize',
    'charge',
    'requestOneTimePayment',
    'changeAmount',
    'pause',
    'resume',
    'cancel',
    'closeOneTimePayment',
    'refund',
    'readAuthorization',
    'searchAuthorizations',
    'readCharge',
    'listCharges',
    'readOneTimePayment',
    'searchCharges'
]);

/** The methods whose name nothing else in the tree has, looked for on any receiver. */
const DISTINCTIVE = new Set([
    'requestOneTimePayment',
    'closeOneTimePayment',
    'readAuthorization',
    'searchAuthorizations',
    'readCharge',
    'listCharges',
    'readOneTimePayment',
    'searchCharges'
]);

/** The keys by which the provider is told what to act on. */
const CALL_KEYS = new Set(['authorizationId', 'chargeId', 'paymentPageId']);

/**
 * The names that hold a provider-side id. In billing, rule 2 checks whatever fills them.
 * `providerFactId` is the `payment` column written from a charge the provider reported.
 */
export const PROVIDER_ID_NAMES: ReadonlySet<string> = new Set([
    ...CALL_KEYS,
    'providerId',
    'providerFactId'
]);

/** Where `providerId` means the payment provider's; elsewhere it names other things. */
const BILLING_CODE = [
    /^packages\/service-core\/src\/services\/billing\//,
    /^packages\/db\/src\/models\/(?:account-closure|addon|agreement|billing|creation|payment|plan|provider|reconciliation|subscription)/,
    /^apps\/api\/src\/(?:routes|services|utils)\/(?:account-closure|addon|agreement|billing|partner-billing|payment|plan|provider-watch|trial|vertical|webhooks)/,
    /^apps\/api\/src\/cron\//
];

/** One use of the provider, or one filled provider id, that the predicate cannot derive. */
export interface Site {
    readonly file: string;
    readonly line: number;
    readonly symbol: string;
    readonly what: string;
}

const inventorySchema = z.array(
    z.strictObject({
        file: z.string().min(1),
        symbol: z.string().min(1),
        sites: z.number().int().positive(),
        reason: z.string().trim().min(1)
    })
);

/** The declaration a name resolves to in its own file, by lexical scope. */
function declarationOf(
    name: ts.Identifier
): ts.VariableDeclaration | ts.BindingElement | ts.ParameterDeclaration | undefined {
    for (let scope: ts.Node = name.parent; scope; scope = scope.parent) {
        if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) {
            if (!ts.isForStatement(scope) && !ts.isForOfStatement(scope)) continue;
        }
        for (const node of nodesOf(scope)) {
            const declares =
                ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isParameter(node);
            if (!declares || !ts.isIdentifier(node.name) || node.name.text !== name.text) continue;
            if (scopeOf(node) === scope) return node;
        }
    }
    return undefined;
}

/** The block, loop, function or file a declaration is visible in. */
function scopeOf(declaration: ts.Node): ts.Node {
    let node = declaration.parent;
    while (
        !ts.isBlock(node) &&
        !ts.isSourceFile(node) &&
        !ts.isFunctionLike(node) &&
        !ts.isForStatement(node) &&
        !ts.isForOfStatement(node)
    )
        node = node.parent;
    return node;
}

/** Whether every value an expression can take is a provider-side id, or nothing at all. */
function isProviderId(node: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): boolean {
    const value = unwrap(node);
    if (value.kind === ts.SyntaxKind.NullKeyword) return true;
    if (ts.isConditionalExpression(value))
        return isProviderId(value.whenTrue, seen) && isProviderId(value.whenFalse, seen);
    if (ts.isBinaryExpression(value)) {
        const kind = value.operatorToken.kind;
        const either =
            kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken;
        return either && isProviderId(value.left, seen) && isProviderId(value.right, seen);
    }
    if (!ts.isIdentifier(value)) {
        const name = lastName(value);
        return name !== undefined && PROVIDER_ID_NAMES.has(name);
    }
    if (value.text === 'undefined') return true;
    const declaration = declarationOf(value);
    if (!declaration || seen.has(declaration)) return false;
    if (ts.isBindingElement(declaration)) {
        const source = declaration.propertyName ?? declaration.name;
        const name =
            ts.isObjectBindingPattern(source) || ts.isArrayBindingPattern(source)
                ? undefined
                : propertyName(source);
        return name !== undefined && PROVIDER_ID_NAMES.has(name);
    }
    if (ts.isVariableDeclaration(declaration) && declaration.initializer)
        return isProviderId(declaration.initializer, new Set([...seen, declaration]));
    return ts.isParameter(declaration) && PROVIDER_ID_NAMES.has(value.text);
}

/** The names by which a file holds the provider: `provider`, its copies and typed parameters. */
function providerNames(sf: ts.SourceFile): ReadonlySet<string> {
    const typeNames = localNames({ sf, names: new Set(['PaymentProvider']) });
    const typed = new Set(['provider']);
    for (const node of nodesOf(sf)) {
        if (
            !ts.isParameter(node) &&
            !ts.isVariableDeclaration(node) &&
            !ts.isPropertySignature(node) &&
            !ts.isPropertyDeclaration(node)
        )
            continue;
        const holds =
            node.type &&
            [...nodesOf(node.type)].some(
                (type) =>
                    ts.isTypeReferenceNode(type) &&
                    ts.isIdentifier(type.typeName) &&
                    typeNames.has(type.typeName.text)
            );
        // A bag that merely contains a provider is not one: only a direct type counts.
        if (!holds || (node.type && ts.isTypeLiteralNode(node.type))) continue;
        if (ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name))
            typed.add(node.name.text.replace(/^#/, ''));
    }
    return localNames({ sf, names: typed });
}

/** The object literal a call hands over, followed through a `const` of the same file. */
function argumentOf(call: ts.CallExpression): ts.ObjectLiteralExpression | undefined {
    const [first] = call.arguments;
    if (!first) return undefined;
    const value = unwrap(first);
    if (ts.isObjectLiteralExpression(value)) return value;
    if (!ts.isIdentifier(value)) return undefined;
    const declaration = declarationOf(value);
    if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer)
        return undefined;
    const initializer = unwrap(declaration.initializer);
    return ts.isObjectLiteralExpression(initializer) ? initializer : undefined;
}

/** The value a property gives to a provider-side name, when it is one. */
function filledId(property: ts.ObjectLiteralElementLike, names: ReadonlySet<string>) {
    if (ts.isShorthandPropertyAssignment(property))
        return names.has(property.name.text) ? property.name : undefined;
    if (!ts.isPropertyAssignment(property)) return undefined;
    const name = propertyName(property.name);
    return name !== undefined && names.has(name) ? property.initializer : undefined;
}

/** Whether a call hands the provider a provider-side id it can name. */
function isKeyed(call: ts.CallExpression): boolean {
    const ids = (argumentOf(call)?.properties ?? []).flatMap(
        (property) => filledId(property, CALL_KEYS) ?? []
    );
    return ids.length > 0 && ids.every((id) => isProviderId(id));
}

/** Whether a member access uses the provider, by its receiver, its name or what it is given. */
function usesProvider(input: {
    readonly access: ts.PropertyAccessExpression | ts.ElementAccessExpression;
    readonly providers: ReadonlySet<string>;
}): boolean {
    const { access, providers } = input;
    const method = lastName(access);
    const receiver = lastName(ownerOf(access) ?? access);
    const onProvider = receiver !== undefined && providers.has(receiver);
    if (method === undefined) return onProvider;
    if (!PROVIDER_METHODS.has(method)) return false;
    if (onProvider || DISTINCTIVE.has(method)) return true;
    const call = access.parent;
    return (
        ts.isCallExpression(call) &&
        call.expression === access &&
        (argumentOf(call)?.properties ?? []).some((property) => filledId(property, CALL_KEYS))
    );
}

/** Whether a node sits where only types live. */
function inType(node: ts.Node): boolean {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (ts.isTypeNode(parent)) return true;
        if (ts.isStatement(parent)) return false;
    }
    return false;
}

/**
 * Reads one file.
 *
 * @param input.sf - The file
 * @returns How many uses of the provider it holds, and the sites the predicate cannot derive
 */
export function inspectSource({ sf }: { readonly sf: ts.SourceFile }): {
    readonly uses: number;
    readonly unproven: readonly Site[];
} {
    const providers = providerNames(sf);
    const checked = BILLING_CODE.some((pattern) => pattern.test(sf.fileName))
        ? PROVIDER_ID_NAMES
        : CALL_KEYS;
    const unproven: Site[] = [];
    let uses = 0;
    const report = (node: ts.Node, what: string) =>
        unproven.push({ file: sf.fileName, line: lineOf(node), symbol: symbolOf(node), what });

    for (const node of nodesOf(sf)) {
        if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
            if (!usesProvider({ access: node, providers }) || inType(node)) continue;
            uses++;
            const call = node.parent;
            const called = ts.isCallExpression(call) && call.expression === node;
            const method = lastName(node) ?? '[dynamic]';
            if (!called) report(node, `takes the provider's ${method} without calling it`);
            else if (method === '[dynamic]' || !isKeyed(call))
                report(node, `calls the provider's ${method} without a provider-side id`);
        } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
            const source = propertyName(
                node.propertyName ?? (ts.isIdentifier(node.name) ? node.name : undefined)
            );
            if (source === undefined || !PROVIDER_METHODS.has(source)) continue;
            const holder = node.parent.parent;
            const from =
                ts.isVariableDeclaration(holder) && holder.initializer
                    ? lastName(holder.initializer)
                    : ts.isBindingElement(holder)
                      ? propertyName(holder.propertyName)
                      : undefined;
            const typed =
                ts.isParameter(holder) && holder.type?.getText(sf).includes('PaymentProvider');
            if (!DISTINCTIVE.has(source) && !typed && !(from !== undefined && providers.has(from)))
                continue;
            uses++;
            report(node, `takes the provider's ${source} without calling it`);
        } else if (ts.isObjectLiteralExpression(node)) {
            for (const property of node.properties) {
                const id = filledId(property, checked);
                if (id && !isProviderId(id) && !isDeclaration(id))
                    report(property, `fills ${propertyName(property.name)} with ${id.getText(sf)}`);
            }
        }
    }
    return { uses, unproven };
}

/**
 * Values that fill no id of a row: `{ providerId: true }` picks a column, `z.string()` and
 * `AiProviderIdSchema` declare a shape, and `'credential'` is a fixed word.
 */
function isDeclaration(node: ts.Expression): boolean {
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
        return true;
    if (ts.isStringLiteralLike(unwrap(node)) || lastName(node)?.endsWith('Schema')) return true;
    let root = unwrap(node);
    while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root))
        root = unwrap(root.expression);
    return ts.isIdentifier(root) && root.text === 'z';
}

/** Matches the sites with the inventory: none missing, none stale, none more than looked at. */
function matchInventory(input: {
    readonly found: readonly Site[];
    readonly declared: z.infer<typeof inventorySchema>;
}): readonly string[] {
    const key = (site: { readonly file: string; readonly symbol: string }) =>
        `${site.file}@${site.symbol}`;
    const groups = new Map<string, Site[]>();
    for (const site of input.found) groups.set(key(site), [...(groups.get(key(site)) ?? []), site]);
    const errors: string[] = [];
    const known = new Set<string>();
    for (const entry of input.declared) {
        const sites = groups.get(key(entry)) ?? [];
        if (known.has(key(entry))) errors.push(`${key(entry)}: declared twice`);
        known.add(key(entry));
        if (sites.length === 0) errors.push(`${key(entry)}: stale entry, nothing left to excuse`);
        else if (sites.length !== entry.sites)
            errors.push(
                `${key(entry)}: ${sites.length} site(s) at line(s) ${sites.map((s) => s.line).join(', ')}, the inventory looked at ${entry.sites}`
            );
    }
    for (const [group, sites] of groups)
        if (!known.has(group))
            for (const site of sites)
                errors.push(`${site.file}:${site.line} ${site.symbol} ${site.what}`);
    return errors;
}

/**
 * Runs the guard over a tree.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.minScannedFiles - Scan floor; defaults to {@link MIN_SCANNED_FILES}
 * @param args.inventory - Injected inventory, for tests
 * @returns The exit code and the report
 */
export function run(
    args: {
        readonly root?: string;
        readonly minScannedFiles?: number;
        readonly inventory?: unknown;
    } = {}
): { readonly exitCode: 0 | 1; readonly output: string } {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const title = '=== GUARD: no provider call is keyed by an agreement child (HOS-3603) ===';
    const fail = (errors: readonly string[]) => ({
        exitCode: 1 as const,
        output: [title, '', ...errors, '', `Exceptions live in ${INVENTORY_PATH}.`].join('\n')
    });
    const files = listProductionFiles({ root }).filter(
        (file) => !file.startsWith(PROVIDER_PACKAGE)
    );
    const minimum = Math.max(1, args.minScannedFiles ?? MIN_SCANNED_FILES);
    if (files.length < minimum)
        return fail([
            `ERROR: only ${files.length} file(s) scanned under ${root}, expected at least ${minimum}`
        ]);
    const parsed = inventorySchema.safeParse(
        args.inventory ?? JSON.parse(readFileSync(join(root, INVENTORY_PATH), 'utf8'))
    );
    if (!parsed.success)
        return fail(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));

    const read = files.map((file) =>
        inspectSource({
            sf: parseSource({ file, source: readFileSync(join(root, file), 'utf8') })
        })
    );
    const uses = read.reduce((total, file) => total + file.uses, 0);
    const errors = matchInventory({
        found: read.flatMap((file) => file.unproven),
        declared: parsed.data
    });
    if (errors.length) return fail(errors);
    return {
        exitCode: 0,
        output: `${title}\nOK: ${uses} use(s) of the provider, ${parsed.data.length} function(s) inventoried; ${files.length} production file(s) scanned`
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
