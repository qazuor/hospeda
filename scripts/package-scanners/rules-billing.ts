/**
 * @file rules-billing.ts
 * @description The `packages/service-core` billing scanners of `check:package-scanners`
 * (HOS-2808 T-7.4). Each rule keeps the header of the vitest file it replaces.
 */

import ts from 'typescript';
import { type ScannerRule, type SourceTree, scanFloor, workspaceSrcRoots } from './core.js';

const SC = 'packages/service-core/src';
const BILLING = `${SC}/services/billing`;
const SCT = 'packages/service-core/test';

/** Removes block comments and `//` comments not preceded by `:` (one combined pass). */
function stripCommentsColon(text: string): string {
    return text.replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
}

/** Removes block comments and `//` comments at line start or after whitespace. */
function stripCommentsSpace(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1');
}

/** Every file under every `packages/*\/src` and `apps/*\/src`, sorted. */
export function productionSourceFiles(tree: SourceTree): readonly string[] {
    return workspaceSrcRoots(tree).flatMap((dir) => tree.walk({ dir }));
}

/**
 * TEST:B5:23 record charge insert discipline: `recordChargeFact` attempts the INSERT
 * before any payment SELECT and takes no lock.
 */
const recordChargeInsert: ScannerRule = {
    id: 'record-charge-insert-discipline',
    origin: `${SCT}/services/billing/payment/record-charge-fact.static.test.ts`,
    check: ({ tree }) => {
        const file = `${BILLING}/payment/record-charge-fact.service.ts`;
        const source = tree.read(file);
        const insertAt = source.indexOf('.insert(payments)');
        if (insertAt < 0) return [`${file}: no .insert(payments)`];
        const out: string[] = [];
        if (/\.from\(payments\)/.test(source.slice(0, insertAt))) {
            out.push(`${file}: SELECT from payments before the INSERT`);
        }
        if (/FOR\s+UPDATE|\.for\s*\(|pg_advisory|\block\b/i.test(source)) {
            out.push(`${file}: takes a lock`);
        }
        return out;
    }
};

/** TEST:B11:18 detector: a provider import or capability in comment-stripped source. */
export function zeroCallViolates(text: string): boolean {
    const source = stripCommentsColon(text);
    return /from\s*['"]@repo\/payments['"]|\b(?:readAuthorization|readCharge|searchAuthorizations|PaymentProvider)\b|\bports\.provider\b/.test(
        source
    );
}

/** TEST:B11:18 zero-call checks have no provider capability. */
const zeroCallChecks: ScannerRule = {
    id: 'zero-call-checks-no-provider',
    origin: `${SCT}/services/billing/reconciliation/zero-call-checks.static.test.ts`,
    check: ({ tree }) =>
        ['zero-call-checks.service.ts', 'addon-without-shutdown-check.ts', 'zero-call-ports.ts']
            .map((name) => `${BILLING}/reconciliation/sweep/${name}`)
            .filter((file) => zeroCallViolates(tree.read(file)))
            .map((file) => `${file}: names a provider import or capability`)
};

/** The TEST:1608:4 env/config detector. */
export const SUMMARY_ENV_SOURCE =
    /process\.env|import\.meta\.env|HOSPEDA_|from\s+['"][^'"]*utils\/env/;

/** TEST:1608:4 summary deadline source guard: no env and no numeric N in the summary. */
const summaryWindowSource: ScannerRule = {
    id: 'summary-window-source',
    origin: `${SCT}/services/billing/reconciliation/summary-window-source.guard.test.ts`,
    check: ({ tree }) => {
        const summary = `${BILLING}/reconciliation/summary`;
        const files = [
            ...tree.walk({ dir: summary }).filter((path) => path.endsWith('.ts')),
            'apps/api/src/cron/jobs/billing-reconciliation-summary.job.ts'
        ];
        const out: string[] = [...scanFloor({ label: summary, files: files.slice(0, -1) })];
        for (const file of files) {
            if (SUMMARY_ENV_SOURCE.test(stripCommentsColon(tree.read(file)))) {
                out.push(`${file}: reads env configuration`);
            }
        }
        const tickFile = `${summary}/run-summary-tick.service.ts`;
        const tick = stripCommentsColon(tree.read(tickFile));
        if (/windowMinutes:\s*\d/.test(tick)) out.push(`${tickFile}: literal windowMinutes`);
        if (/\+\s*\d+\s*\*\s*60_?000/.test(tick)) out.push(`${tickFile}: literal minute math`);
        if ((tick.match(/values\?\.\['19'\]\?\.minutes/g) ?? []).length !== 1) {
            out.push(`${tickFile}: must read values?.['19']?.minutes exactly once`);
        }
        return out;
    }
};

/**
 * TEST:1741:4 every S2 activation has the shared post-commit step. An agreement payer
 * (HOS-3553) activates only through `activateAgreementPayer`, whose returned `afterCommit` is
 * `afterAgreementActivated`: the function must wire it and every caller must run it.
 */
const activationAfterCommit: ScannerRule = {
    id: 'activation-after-commit',
    origin: `${SCT}/services/billing/subscription/activation-after-commit.guard.test.ts`,
    check: ({ tree }) => {
        const callers = tree
            .walk({ dir: BILLING })
            .filter((path) => path.endsWith('.ts'))
            .map((path) => ({
                path: path.slice(BILLING.length + 1),
                code: stripCommentsSpace(tree.read(path))
            }))
            .filter(
                ({ path, code }) =>
                    path !== 'subscription/activate-pending-with-signup-notice.ts' &&
                    /\bactivatePendingWithSignupNotice\s*\(/.test(code)
            );
        const out: string[] = [];
        if (callers.length < 3)
            out.push(`only ${callers.length} activation site(s), expected >= 3`);
        for (const { path, code } of callers) {
            if (!/\bafterSubscriptionActivated\s*\(/.test(code)) {
                out.push(`${BILLING}/${path}: activates without afterSubscriptionActivated`);
            }
        }
        for (const expected of [
            'notice/complement-authorized.ts',
            'subscription/activate-subscription.service.ts',
            'subscription/expire-authorization-windows.service.ts'
        ]) {
            if (!callers.some(({ path }) => path === expected)) {
                out.push(`${BILLING}/${expected}: no longer an activation site`);
            }
        }
        const agreementFile = 'agreement/activate-agreement-payer.ts';
        const agreementCode = stripCommentsSpace(tree.read(`${BILLING}/${agreementFile}`));
        if (!/\bafterCommit:\s*\(\)\s*=>\s*afterAgreementActivated\s*\(/.test(agreementCode)) {
            out.push(`${BILLING}/${agreementFile}: afterCommit is not afterAgreementActivated`);
        }
        for (const path of tree.walk({ dir: BILLING })) {
            if (!path.endsWith('.ts') || path === `${BILLING}/${agreementFile}`) continue;
            const code = stripCommentsSpace(tree.read(path));
            if (/\bactivateAgreementPayer\s*\(/.test(code) && !/\bafterCommit\s*\(/.test(code)) {
                out.push(`${path}: activates an agreement without running afterCommit`);
            }
        }
        return out;
    }
};

/** HOS-1562: the required complement hooks of one source, in order. */
export function missingComplementHooks(source: string): string[] {
    const code = stripCommentsSpace(source);
    const missing: string[] = [];
    if (code.includes('suspendForArrears(')) {
        const write = code.indexOf('writeArrearsSuspension(');
        const pause = code.indexOf('pauseComplementsS32(');
        if (write < 0 || pause <= write)
            missing.push('S6 pause must follow writeArrearsSuspension');
    }
    if (code.includes('suspendForChargeback(')) {
        const write = code.indexOf('writeChargebackSuspension(');
        const pause = code.indexOf('pauseComplementsS32(');
        if (write < 0 || pause <= write) {
            missing.push('Chargeback S6 complement pause must follow its transaction');
        }
    }
    if (code.includes('cancelActiveSubscription(')) {
        const s11 = code.slice(code.indexOf('cancelActiveSubscription('));
        const write = s11.indexOf('writeS11Cancellation(');
        const cancel = s11.indexOf('cancelComplementsByS11Rule(');
        if (cancel < 0) missing.push('S11 hook');
        else if (write < 0 || cancel <= write) {
            missing.push('S11 complement hook must follow writeS11Cancellation');
        }
    }
    if (code.includes('reactivateSuspendedOnCreditedPayment(')) {
        if (!code.includes('resumeComplementsS33(')) missing.push('S7 resume hook');
        if (!code.includes('cancelComplementsByS11Rule(')) missing.push('S7 S11 hook');
    }
    if (
        code.includes('mirrorOurCancellationOnActive(') &&
        !code.includes('cancelComplementsByS11Rule(')
    ) {
        missing.push('mirror S11 hook');
    }
    if (code.includes('endScheduledServices(')) {
        if (!code.includes('pauseComplementsS32(')) missing.push('S12 S32 hook');
        if (!code.includes("'PRINCIPAL_LEFT_LIVE_ROWS'")) missing.push('S12 trigger');
    }
    return missing;
}

/** HOS-1562 complement composition hooks, in their transition functions and order. */
const complementHooks: ScannerRule = {
    id: 'complement-hooks',
    origin: `${SCT}/services/billing/subscription/complement-hooks.guard.test.ts`,
    check: ({ tree }) => {
        const hookFiles = [
            'subscription/suspend-for-arrears.service.ts',
            'subscription/suspend-for-chargeback.service.ts',
            'subscription/reactivate-suspended.service.ts',
            'notice/mirror-our-cancellation-on-active.ts',
            'subscription/end-scheduled-services.service.ts',
            'subscription/cancel-active-subscription.service.ts'
        ].map((path) => `${BILLING}/${path}`);
        const out: string[] = [];
        const sources = hookFiles.map((file) => {
            const source = stripCommentsSpace(tree.read(file));
            for (const missing of missingComplementHooks(source)) out.push(`${file}: ${missing}`);
            return source;
        });
        const hooks = (
            sources
                .join('\n')
                .match(
                    /\b(?:pauseComplementsS32|resumeComplementsS33|cancelComplementsByS11Rule)\(/g
                ) ?? []
        ).length;
        if (hooks !== 7) out.push(`expected 7 complement hook calls, found ${hooks}`);
        for (const file of [
            'apps/api/src/routes/webhooks/mercadopago-ports.ts',
            'apps/api/src/cron/jobs/billing-reconciliation-sweep.job.ts',
            'apps/api/src/cron/jobs/subscription-window-expiry.job.ts'
        ]) {
            if (!stripCommentsSpace(tree.read(file)).includes('buildComplementPolicyPorts')) {
                out.push(`${file}: must use buildComplementPolicyPorts`);
            }
        }
        return out;
    }
};

/** HOS-2780 D-4: the covered_period insert sites in one file's source. */
export function countCoveredPeriodInserts(source: string): number {
    const aliases = [...source.matchAll(/\bcoveredPeriods\s+as\s+(\w+)/g)].map((m) => m[1] ?? '');
    let count = 0;
    for (const identifier of ['coveredPeriods', ...aliases.filter(Boolean)]) {
        const drizzle = new RegExp(`\\.insert\\(\\s*(?:\\w+\\.)?${identifier}\\b`, 'g');
        count += [...source.matchAll(drizzle)].length;
    }
    count += [
        ...source.matchAll(
            /\b(?:INSERT\s+INTO|COPY)\s+(?:"?public"?\.)?"?covered_period"?(?![\w])/gi
        )
    ].length;
    count += [...source.matchAll(/\bcoveredPeriodModel\s*\.\s*(?:create|createMany|insert)\b/g)]
        .length;
    return count;
}

const COVERED_PERIOD_SKIP = new Set(['dist', 'build', '.turbo', 'test', 'migrations', 'coverage']);

/**
 * HOS-2780 AC-11b tripwire (D-4): `payment.credited` is translated from `covered_period`
 * INSERTs, so a covered period is born only at the four spec 7.5 sites. It looks for a
 * Drizzle insert of the `coveredPeriods` table (spacing, newlines, a `schema.` prefix, an
 * alias), a raw SQL insert or copy into the table (any case, optional schema and quotes),
 * and a model `create`/`insert`/`createMany`. Tests and migrations are out of scope:
 * neither runs in production. `scripts/` is scanned too, so this file and the fixture
 * tests spell the patterns so they do not match themselves.
 */
const coveredPeriodInserts: ScannerRule = {
    id: 'covered-period-insert-sites',
    origin: `${SCT}/services/integration/covered-period-insert-sites.guard.test.ts`,
    check: ({ tree }) => {
        const expected: Readonly<Record<string, number>> = {
            [`${BILLING}/payment/credit-payment.service.ts`]: 1,
            [`${BILLING}/subscription/register-manual-payment.service.ts`]: 1,
            [`${BILLING}/subscription/manual-payment-reimputation.ts`]: 1,
            [`${BILLING}/subscription/register-unallocated-manual-payment.service.ts`]: 1
        };
        const skipDir = (name: string): boolean =>
            COVERED_PERIOD_SKIP.has(name) || name.startsWith('.');
        const found: Record<string, number> = {};
        for (const dir of ['scripts', ...workspaceSrcRoots(tree)]) {
            for (const file of tree.walk({ dir, skipDir })) {
                const name = file.slice(file.lastIndexOf('/') + 1);
                if (name.startsWith('.') || !/\.(ts|tsx|mts|cts|js|mjs|sql)$/.test(name)) continue;
                if (/\.(test|spec)\.\w+$/.test(name)) continue;
                const sites = countCoveredPeriodInserts(tree.read(file));
                if (sites > 0) found[file] = sites;
            }
        }
        const keys = new Set([...Object.keys(expected), ...Object.keys(found)]);
        return [...keys]
            .sort()
            .filter((file) => expected[file] !== found[file])
            .map(
                (file) =>
                    `${file}: ${found[file] ?? 0} covered_period insert site(s), expected ${expected[file] ?? 0} (HOS-2780 D-4: only real money may create one; spec 7.5 lists the four sites)`
            );
    }
};

const GRANT_REASON =
    /'(?:PERMANENT_GRANT_[A-Z_]+|INVALID_PERMANENT_GRANT_INPUT|ADMINISTRATIVE_ACTION_FORBIDDEN)'/g;

/** GUARD: the permanent grant acts authorize and every rejection is typed. */
const permanentGrantRejections: ScannerRule = {
    id: 'permanent-grant-rejections',
    origin: `${SCT}/services/billing/grant/permanent-grant-rejections.guard.test.ts`,
    check: ({ tree }) => {
        const dir = `${BILLING}/grant`;
        const files = tree.walk({ dir, shallow: true }).filter((path) => path.endsWith('.ts'));
        const sources = new Map(files.map((path) => [path.slice(dir.length + 1), tree.read(path)]));
        const out: string[] = [...scanFloor({ label: dir, files, min: 4 })];
        const authorization = sources.get('permanent-grant-authorization.ts');
        if (authorization === undefined)
            return [...out, `${dir}/permanent-grant-authorization.ts: missing`];
        const allowlist = new Set(authorization.match(GRANT_REASON) ?? []);
        const all = [...sources.values()].join('\n');
        for (const name of [
            'grantPermanentGrant',
            'anchorPermanentGrantVertical',
            'revokePermanentGrant',
            'resumePermanentGrant'
        ]) {
            const start = all.indexOf(`export async function ${name}`);
            if (start < 0) {
                out.push(`${name} must remain exported`);
                continue;
            }
            const next = all.indexOf('\nexport ', start + 1);
            const body = all.slice(start, next < 0 ? undefined : next);
            for (const call of ['assertPermanentGrantPermitted(', 'assertPermanentGrantSubject(']) {
                if (!body.includes(call)) out.push(`${name}: must call ${call}`);
            }
            if (!/actor\s*:\s*Actor/.test(body.slice(0, body.indexOf('): Promise<')))) {
                out.push(`${name}: must take an actor: Actor`);
            }
        }
        const exceptions = new Set(["'PERMANENT_GRANT_ROW_CHANGED'", "'PERMANENT_GRANT_ADDON'"]);
        const mapped =
            /new ServiceError\(ServiceErrorCode\.([A-Z_]+),[\s\S]{0,280}?'((?:PERMANENT_GRANT_[A-Z_]+|INVALID_PERMANENT_GRANT_INPUT|ADMINISTRATIVE_ACTION_FORBIDDEN))'/g;
        for (const [name, source] of sources) {
            if (/\.roles\b/.test(source)) out.push(`${name}: authorizes by .roles`);
            if (/import[^;]*\bRoleEnum\b/s.test(source)) out.push(`${name}: imports RoleEnum`);
            if (name === 'permanent-grant-authorization.ts') continue;
            for (const reason of source.match(GRANT_REASON) ?? []) {
                if (!exceptions.has(reason) && !allowlist.has(reason)) {
                    out.push(`${name} has unregistered reason ${reason}`);
                }
            }
            for (const match of source.matchAll(mapped)) {
                const reason = match[2] ?? '';
                if (!allowlist.has(`'${reason}'`)) continue;
                const expected =
                    reason === 'ADMINISTRATIVE_ACTION_FORBIDDEN'
                        ? 'FORBIDDEN'
                        : reason === 'PERMANENT_GRANT_NOT_FOUND'
                          ? 'NOT_FOUND'
                          : [
                                  'PERMANENT_GRANT_ALREADY_LIVE',
                                  'PERMANENT_GRANT_VERTICAL_ALREADY_ANCHORED'
                              ].includes(reason)
                            ? 'ALREADY_EXISTS'
                            : 'VALIDATION_ERROR';
                if (match[1] !== expected)
                    out.push(`${name}: ${reason} maps to ${match[1]}, expected ${expected}`);
            }
        }
        return out;
    }
};

/** Sites under `services/billing` that may emit a fact without an agreement-child skip, and why. */
const AGREEMENT_FACT_ALLOWLIST: Readonly<Record<string, string>> = {
    'payment/credit-payment.service.ts': 'payments hang from the payer; a child has none',
    'payment/record-charge-fact.service.ts': 'payments hang from the payer; a child has none',
    'addon/addon-fact-emit.ts': 'add-on rows only, never an agreement child',
    'agreement/activate-agreement-payer.ts': 'reads the ACUERDO payer row only'
};

/** The local names each billing-fact helper is bound to: its own name plus any import alias. */
interface FactNames {
    readonly emit: Set<string>;
    readonly build: Set<string>;
    readonly skip: Set<string>;
}

function factNames(sf: ts.SourceFile): FactNames {
    const emit = new Set(['emitBillingFact']);
    const build = new Set(['buildSuspendedFact']);
    const skip = new Set(['isAgreementChild']);
    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && node.importClause?.namedBindings) {
            const bindings = node.importClause.namedBindings;
            if (ts.isNamedImports(bindings)) {
                for (const element of bindings.elements) {
                    const imported = element.propertyName?.text ?? element.name.text;
                    if (imported === 'emitBillingFact') emit.add(element.name.text);
                    else if (imported === 'buildSuspendedFact') build.add(element.name.text);
                    else if (imported === 'isAgreementChild') skip.add(element.name.text);
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return { emit, build, skip };
}

/** One emission site: an `emitBillingFact`/`buildSuspendedFact` call or a direct sink `.emit`. */
interface EmissionSite {
    readonly call: ts.CallExpression;
    readonly kind: 'emit' | 'build' | 'sink';
}

function isFactSinkReceiver(node: ts.Expression): boolean {
    if (ts.isIdentifier(node)) return node.text === 'billingFacts' || node.text === 'sink';
    if (ts.isPropertyAccessExpression(node))
        return node.name.text === 'billingFacts' || node.name.text === 'sink';
    return false;
}

function emissionSites(sf: ts.SourceFile, names: FactNames): EmissionSite[] {
    const sites: EmissionSite[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
            const expression = node.expression;
            if (ts.isIdentifier(expression)) {
                if (names.build.has(expression.text)) sites.push({ call: node, kind: 'build' });
                else if (names.emit.has(expression.text)) sites.push({ call: node, kind: 'emit' });
            } else if (
                ts.isPropertyAccessExpression(expression) &&
                expression.name.text === 'emit' &&
                isFactSinkReceiver(expression.expression)
            ) {
                sites.push({ call: node, kind: 'sink' });
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return sites;
}

function isFunctionLike(node: ts.Node): boolean {
    return (
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)
    );
}

/** The nearest enclosing function, or the source file for a module-level site. */
function owner(node: ts.Node): ts.Node {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (isFunctionLike(parent)) return parent;
    }
    return node.getSourceFile();
}

/** Whether the scope calls `isAgreementChild` with its result used, not an ignored statement. */
function usesAgreementChildSkip(scope: ts.Node, names: FactNames): boolean {
    let used = false;
    const visit = (node: ts.Node): void => {
        if (used) return;
        // A skip inside a nested function does not guard this scope's sites.
        if (node !== scope && isFunctionLike(node)) return;
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            names.skip.has(node.expression.text) &&
            !ts.isExpressionStatement(node.parent)
        ) {
            used = true;
            return;
        }
        ts.forEachChild(node, visit);
    };
    visit(scope);
    return used;
}

/** Whether the identifier is assigned the result of `buildSuspendedFact` in the file. */
function isBuildResult(sf: ts.SourceFile, identifier: string, names: FactNames): boolean {
    let found = false;
    const visit = (node: ts.Node): void => {
        if (found) return;
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.name.text === identifier &&
            node.initializer
        ) {
            let initializer = node.initializer;
            while (
                ts.isAsExpression(initializer) ||
                ts.isSatisfiesExpression(initializer) ||
                ts.isParenthesizedExpression(initializer)
            ) {
                initializer = initializer.expression;
            }
            if (
                ts.isCallExpression(initializer) &&
                ts.isIdentifier(initializer.expression) &&
                names.build.has(initializer.expression.text)
            ) {
                found = true;
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return found;
}

function propertyName(node: ts.PropertyName): string | null {
    if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node))
        return node.text;
    return null;
}

/** Whether an `emitBillingFact` site emits a fact that can never be a child (ACUERDO or a builder result). */
function emitsPayerOnlyFact(sf: ts.SourceFile, site: EmissionSite, names: FactNames): boolean {
    const object = site.call.arguments.find(ts.isObjectLiteralExpression);
    if (!object) return false;
    const factProperty = object.properties.find(
        (property): property is ts.PropertyAssignment =>
            ts.isPropertyAssignment(property) && propertyName(property.name) === 'fact'
    );
    if (!factProperty) return false;
    const fact = factProperty.initializer;
    if (ts.isObjectLiteralExpression(fact)) {
        return fact.properties.some(
            (property) =>
                ts.isPropertyAssignment(property) &&
                propertyName(property.name) === 'subscriptionClass' &&
                ts.isStringLiteral(property.initializer) &&
                property.initializer.text === 'ACUERDO'
        );
    }
    if (ts.isIdentifier(fact)) return isBuildResult(sf, fact.text, names);
    return false;
}

/**
 * HOS-3547 (D23): every `emitBillingFact(` / `buildSuspendedFact(` / direct sink `.emit(` site
 * under `services/billing` must skip an agreement child or be allowlisted with a reason. A site is
 * checked per SITE, over the TypeScript AST: it is covered when it is a `buildSuspendedFact` call
 * (the skip lives in the builder), when it emits a fact that cannot be a child (a hard-coded
 * `subscriptionClass: 'ACUERDO'` payer fact, or a fact built by `buildSuspendedFact`), or when its
 * enclosing function calls `isAgreementChild` with the result used. A direct `billingFacts.emit`
 * (or an import alias of `emitBillingFact`) is a bypass and is always a violation. An allowlist
 * entry whose file no longer emits is a violation, so a stale entry fails closed.
 *
 * Blind spot (header): a fact emitted through a helper with any other name, or an
 * `isAgreementChild` call that is used in a nested function but does not guard the site; the rule
 * does not prove data flow, only that a used skip exists in the site's function.
 */
const agreementChildEmitsNoFact: ScannerRule = {
    id: 'agreement-child-emits-no-fact',
    origin: `${SCT}/services/billing/facts/agreement-child-emits-no-fact.guard.test.ts`,
    check: ({ tree }) => {
        const out: string[] = [];
        const relative = (file: string): string => file.slice(BILLING.length + 1);
        for (const file of tree.walk({ dir: BILLING })) {
            if (!file.endsWith('.ts')) continue;
            const name = relative(file);
            if (name === 'facts/billing-fact-sink.ts') continue; // the sink/helper, not an emitter
            const source = tree.read(file);
            const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
            const names = factNames(sf);
            const allowlisted = AGREEMENT_FACT_ALLOWLIST[name] !== undefined;
            for (const site of emissionSites(sf, names)) {
                const covered =
                    site.kind === 'build' ||
                    (site.kind === 'emit' &&
                        (allowlisted ||
                            emitsPayerOnlyFact(sf, site, names) ||
                            usesAgreementChildSkip(owner(site.call), names)));
                if (covered) continue;
                const position = sf.getLineAndCharacterOfPosition(site.call.getStart(sf));
                out.push(
                    `${file}:${position.line + 1}: emits a billing fact without an agreement-child skip`
                );
            }
        }
        for (const [name, reason] of Object.entries(AGREEMENT_FACT_ALLOWLIST)) {
            const file = `${BILLING}/${name}`;
            const sf = ts.createSourceFile(file, tree.read(file), ts.ScriptTarget.Latest, true);
            if (emissionSites(sf, factNames(sf)).length === 0) {
                out.push(`${file}: allowlisted (${reason}) but has no billing fact site`);
            }
        }
        return out;
    }
};

/** The billing scanners that read named files or one billing directory. */
export const BILLING_RULES: readonly ScannerRule[] = [
    recordChargeInsert,
    zeroCallChecks,
    summaryWindowSource,
    activationAfterCommit,
    complementHooks,
    coveredPeriodInserts,
    permanentGrantRejections,
    agreementChildEmitsNoFact
];
