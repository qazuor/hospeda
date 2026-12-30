/**
 * @file rules-billing.ts
 * @description The `packages/service-core` billing scanners of `check:package-scanners`
 * (HOS-2808 T-7.4). Each rule keeps the header of the vitest file it replaces.
 */

import { type ScannerRule, type SourceTree, scanFloor, workspaceSrcRoots } from './core.js';
import { agreementChildEmitsNoFact } from './rules-agreement-facts.js';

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

/** The one door of a provider-read activation (HOS-3559) and the three sites that must use it. */
const ACTIVATION_FUNNEL = 'subscription/activate-pending-funnel.ts';
const ACTIVATION_SITES = [
    'notice/process-provider-notice.service.ts',
    'subscription/activate-subscription.service.ts',
    'subscription/expire-authorization-windows.service.ts'
];

/** MP1's branch for an agreement payer (HOS-3405): the fourth activation site, split in two. */
const AGREEMENT_REGISTRATION = 'agreement/register-agreement-installment.ts';
const MANUAL_REGISTRATION = 'subscription/register-manual-payment.service.ts';

/**
 * TEST:1741:4 every S2 activation has the shared post-commit step. The three provider sites
 * activate through one funnel, `activatePending` (HOS-3559), the only caller of
 * `activatePendingWithSignupNotice`, which must run `afterSubscriptionActivated`. An agreement
 * payer (HOS-3553) activates only through `activateAgreementPayer`, whose returned `afterCommit`
 * is `afterAgreementActivated`: the function must wire it and every caller must run it. MP1's
 * branch (HOS-3405) hands the closure back to the registration, which runs it after its commit.
 */
const activationAfterCommit: ScannerRule = {
    id: 'activation-after-commit',
    origin: `${SCT}/services/billing/subscription/activation-after-commit.guard.test.ts`,
    check: ({ tree }) => {
        const out: string[] = [];
        for (const site of ACTIVATION_SITES) {
            const code = stripCommentsSpace(tree.read(`${BILLING}/${site}`));
            if (!/\bactivatePending\s*\(/.test(code))
                out.push(`${BILLING}/${site}: does not activate through the funnel`);
        }
        const funnel = stripCommentsSpace(tree.read(`${BILLING}/${ACTIVATION_FUNNEL}`));
        if (!/\bactivatePendingWithSignupNotice\s*\(/.test(funnel))
            out.push(`${BILLING}/${ACTIVATION_FUNNEL}: no longer activates a principal`);
        if (!/\bafterSubscriptionActivated\s*\(/.test(funnel))
            out.push(
                `${BILLING}/${ACTIVATION_FUNNEL}: activates without afterSubscriptionActivated`
            );
        for (const path of tree.walk({ dir: BILLING })) {
            if (
                !path.endsWith('.ts') ||
                path === `${BILLING}/${ACTIVATION_FUNNEL}` ||
                path === `${BILLING}/subscription/activate-pending-with-signup-notice.ts`
            )
                continue;
            if (/\bactivatePendingWithSignupNotice\s*\(/.test(stripCommentsSpace(tree.read(path))))
                out.push(`${path}: activates a principal outside the funnel`);
        }
        const agreementFile = 'agreement/activate-agreement-payer.ts';
        const agreementCode = stripCommentsSpace(tree.read(`${BILLING}/${agreementFile}`));
        if (!/\bafterCommit:\s*\(\)\s*=>\s*afterAgreementActivated\s*\(/.test(agreementCode)) {
            out.push(`${BILLING}/${agreementFile}: afterCommit is not afterAgreementActivated`);
        }
        for (const path of tree.walk({ dir: BILLING })) {
            if (
                !path.endsWith('.ts') ||
                path === `${BILLING}/${agreementFile}` ||
                path === `${BILLING}/${AGREEMENT_REGISTRATION}`
            )
                continue;
            const code = stripCommentsSpace(tree.read(path));
            if (/\bactivateAgreementPayer\s*\(/.test(code) && !/\bafterCommit\s*\(/.test(code)) {
                out.push(`${path}: activates an agreement without running afterCommit`);
            }
        }
        const handBack = stripCommentsSpace(tree.read(`${BILLING}/${AGREEMENT_REGISTRATION}`));
        if (!/\breturn\s*\{\s*afterCommit:\s*activation\.afterCommit\s*\}/.test(handBack))
            out.push(`${BILLING}/${AGREEMENT_REGISTRATION}: does not hand back the after-commit`);
        const registration = stripCommentsSpace(tree.read(`${BILLING}/${MANUAL_REGISTRATION}`));
        if (
            !/\bactivateAgreementRegistration\s*\(/.test(registration) ||
            !/\bagreementAfterCommit\s*\(\s*\)/.test(registration)
        )
            out.push(
                `${BILLING}/${MANUAL_REGISTRATION}: registers without running the after-commit`
            );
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
