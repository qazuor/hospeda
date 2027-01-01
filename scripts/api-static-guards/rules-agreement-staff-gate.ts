/**
 * @file rules-agreement-staff-gate.ts
 * @description api static guard of the agreement staff gate (HOS-2211 D25, AC-10.3).
 */

import ts from 'typescript';
import { API_SRC, type ApiStaticRule, stripCommentsKeepUrls } from './core.js';

/**
 * The admin route folders whose subject is, or could reach, a commercial agreement row. The last
 * two act on a grant and on a plan version: they are here so a new act that takes a subscription
 * cannot appear in them unseen.
 */
const FOLDERS = [
    'billing-subscription',
    'billing-refund',
    'billing-reconciliation',
    'billing-permanent-grant',
    'billing-plan-migration'
] as const;

/**
 * The other `billing*` folders with admin routes, and why none of their acts names a row of an
 * agreement. A new `billing*` folder fails until it is added to {@link FOLDERS} or here.
 */
export const FOLDERS_WITHOUT_AGREEMENT_SUBJECT: Readonly<Record<string, string>> = {
    'billing-addon-product': 'add-on catalog: publishes, prices and retires products',
    'billing-agreement': 'every route requires BILLING_MANAGE_AGREEMENTS itself (AC-1.2)',
    'billing-deadlines': 'platform deadlines, no customer row',
    'billing-insights': 'aggregated reads',
    'billing-price': 'cycle price of a plan version with no customers',
    'billing-promo': 'promo code catalog',
    'billing-referral': 'voids a referral or its reward; it does not act on an agreement'
};

const GATE = 'assertAgreementStaffAccess(';
const GATE_NAMES: ReadonlySet<string> = new Set([
    'assertAgreementStaffAccess',
    'assertAgreementStaffAccessForSubscription'
]);

/**
 * Whether something between the node and its enclosing function can skip it: a branch, a loop, a
 * `catch` or a short-circuit. A gate behind a condition is not a gate.
 */
function isConditional(node: ts.Node): boolean {
    let child: ts.Node = node;
    for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
        if (ts.isFunctionLike(parent)) return false;
        const skipped =
            ((ts.isIfStatement(parent) || ts.isSwitchStatement(parent)) &&
                child !== parent.expression) ||
            (ts.isConditionalExpression(parent) && child !== parent.condition) ||
            (ts.isBinaryExpression(parent) && child === parent.right) ||
            ts.isIterationStatement(parent, false) ||
            ts.isCatchClause(parent);
        if (skipped) return true;
    }
    return false;
}

/** The positions of the gate calls of a source that nothing around them can skip. */
function gateCalls(source: string): readonly number[] {
    if (!source.includes('assertAgreementStaffAccess')) return [];
    const positions: number[] = [];
    const file = ts.createSourceFile('gate.ts', source, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            GATE_NAMES.has(node.expression.text) &&
            !isConditional(node)
        )
            positions.push(node.getStart(file));
        ts.forEachChild(node, visit);
    };
    visit(file);
    return positions;
}
const REVOCATION_SERVICE =
    'packages/service-core/src/services/billing/subscription/revocation-reading.ts';

/** What was decided about one admin route. */
export type StaffGateDecision =
    /** The handler itself calls the gate. */
    | { readonly gate: 'HANDLER' }
    /** The service or helper the handler calls runs the gate at its first lookup. */
    | {
          readonly gate: 'SERVICE';
          readonly file: string;
          /** How many gate calls the file must keep, when its act needs more than one. */
          readonly calls?: number;
      }
    /** A read that shows data and offers no act: not gated, only allowed for a GET. */
    | { readonly gate: 'READ'; readonly why: string }
    /**
     * An act that never resolves to an agreement row. When a service keeps those rows out,
     * `proof` is the code that does it and must stay there.
     */
    | {
          readonly gate: 'NOT_REACHED';
          readonly why: string;
          readonly proof?: { readonly file: string; readonly code: string };
      }
    /** Must be gated and is not yet: the leaf that owes it. */
    | { readonly gate: 'PENDING'; readonly leaf: string };

const HANDLER: StaffGateDecision = { gate: 'HANDLER' };
const SUBSCRIPTION_SERVICES = 'packages/service-core/src/services/billing/subscription';
const service = (name: string): StaffGateDecision => ({
    gate: 'SERVICE',
    file: `${SUBSCRIPTION_SERVICES}/${name}.service.ts`
});
/** A helper of the route file itself, shared by its routes, reads the row and gates it. */
const helper = (name: string): StaffGateDecision => ({
    gate: 'SERVICE',
    file: `${API_SRC}/routes/billing-subscription/admin/${name}.ts`
});
/** Both late payment acts read and gate the row in their shared check. */
const LATE_PAYMENT: StaffGateDecision = {
    gate: 'SERVICE',
    file: `${SUBSCRIPTION_SERVICES}/late-manual-payment-check.ts`
};
const GRANT: StaffGateDecision = {
    gate: 'NOT_REACHED',
    why: 'S13 refuses a vertical with a live agreement child for every actor (AC-9.1)',
    proof: {
        file: 'packages/service-core/src/services/billing/grant/permanent-grant-s13.ts',
        code: 'throw permanentGrantVerticalInAgreement()'
    }
};
const GRANT_REVOCATION: StaffGateDecision = {
    gate: 'NOT_REACHED',
    why: 'revoking ends the grant and its add-ons; it writes no subscription of the customer'
};
const PLAN_MIGRATION: StaffGateDecision = {
    gate: 'NOT_REACHED',
    why: 'the cohort is PRINCIPAL rows not paid by an agreement, so no payer and no child enters it',
    proof: {
        file: 'packages/service-core/src/services/billing/plan-migration/plan-migration-cohort.ts',
        code: "ne(subscriptions.paymentMethod, 'AGREEMENT')"
    }
};
const REFUND = 'packages/service-core/src/services/billing/refund';
const refundService = (name: string): StaffGateDecision => ({
    gate: 'SERVICE',
    file: `${REFUND}/${name}.service.ts`
});
const read = (why: string): StaffGateDecision => ({ gate: 'READ', why });

/** One decision per admin route of {@link FOLDERS}, keyed by its exported name. */
export const AGREEMENT_STAFF_GATE_DECISIONS: Readonly<Record<string, StaffGateDecision>> = {
    adminSubscriptionCancellationPreviewRoute: HANDLER,
    adminCancelSubscriptionRoute: HANDLER,
    adminPlanChangeOptionsRoute: HANDLER,
    adminPlanChangeRoute: HANDLER,
    adminSubscriptionRevocationPreviewRoute: { gate: 'SERVICE', file: REVOCATION_SERVICE },
    adminRevokeSubscriptionRoute: { gate: 'SERVICE', file: REVOCATION_SERVICE },

    adminCourtesyGrantPreviewRoute: helper('courtesy-grant'),
    adminGrantCourtesyRoute: helper('courtesy-grant'),
    adminCourtesyRevokePreviewRoute: HANDLER,
    adminRevokeCourtesyRoute: HANDLER,
    adminSubscriptionPausePreviewRoute: helper('pause'),
    adminPauseSubscriptionRoute: helper('pause'),
    adminResumeSubscriptionRoute: helper('pause'),
    adminManualPaymentRegistrationPreviewRoute: service('register-manual-payment'),
    adminRegisterManualPaymentRoute: service('register-manual-payment'),
    adminManualUnpaidPreviewRoute: service('declare-manual-unpaid'),
    adminDeclareManualUnpaidRoute: service('declare-manual-unpaid'),
    adminLateManualPaymentPreviewRoute: LATE_PAYMENT,
    adminRegisterLateManualPaymentRoute: LATE_PAYMENT,
    adminUnallocatedManualPaymentPreviewRoute: service('register-unallocated-manual-payment'),
    adminRegisterUnallocatedManualPaymentRoute: service('register-unallocated-manual-payment'),

    adminPreviewPermanentGrantRoute: GRANT,
    adminGrantPermanentGrantRoute: GRANT,
    adminPreviewPermanentGrantAnchorRoute: GRANT,
    adminAnchorPermanentGrantRoute: GRANT,
    adminPermanentGrantRevocationPreviewRoute: GRANT_REVOCATION,
    adminRevokePermanentGrantRoute: GRANT_REVOCATION,
    adminPreviewPlanMigrationRoute: PLAN_MIGRATION,
    adminLaunchPlanMigrationRoute: PLAN_MIGRATION,
    adminCancelPlanMigrationRoute: PLAN_MIGRATION,

    // One call before the provider is read, another under the locks of the write.
    adminSettleRefundRemainderRoute: {
        gate: 'SERVICE',
        file: `${REFUND}/settle-refund-remainder.service.ts`,
        calls: 2
    },
    adminSettleExternalChargeRoute: {
        gate: 'SERVICE',
        file: 'packages/service-core/src/services/billing/payment/settle-external-charge.service.ts'
    },
    adminSettleExternalRefundRoute: refundService('settle-external-refund'),
    adminDeclineRefundRoute: refundService('decline-refund'),
    adminRetryRefundProviderCallsRoute: refundService('retry-refund-provider-calls'),
    adminConfirmRefundRoute: refundService('confirm-refund'),
    adminLiftReconciliationMarkRoute: {
        gate: 'SERVICE',
        file: 'packages/service-core/src/services/billing/reconciliation/lift-reconciliation-mark-by-admin.service.ts'
    },

    adminListSubscriptionsRoute: read('the admin list shows agreement rows (AC-10.1)'),
    adminSubscriptionOverviewRoute: read('the admin detail is not gated (AC-10.3)'),
    adminInspectSubscriptionRoute: read('the admin detail is not gated (AC-10.3)'),
    adminSubscriptionPaymentsRoute: read('payment history of the detail'),
    adminSubscriptionOpenRefundsRoute: read('open refunds of the detail'),
    adminListManualPaymentsRoute: read('installment list of the detail'),
    adminListStuckRefundsRoute: read('refund listing'),
    adminReadStuckRefundRoute: read('one row of that listing; the acts on it are gated'),
    adminListProposedRefundsRoute: read('refund listing'),
    listReconciliationMarksRoute: read('mark listing (AC-10.3)'),
    readReconciliationMarkEventsRoute: read('history of one mark'),
    adminLivePermanentGrantRoute: read('the live grant of one customer'),
    adminPlanMigrationOptionsRoute: read('public plan versions a migration can use'),
    adminListPlanMigrationsRoute: read('migration listing'),
    adminGetPlanMigrationDetailRoute: read('migration detail'),
    adminListRetiredPlanVersionsRoute: read('retired plan versions')
};

/**
 * Every admin route on a subscription, refund, reconciliation mark, permanent grant or plan
 * migration has a decision about the
 * agreement staff gate, and the gated ones call `assertAgreementStaffAccess`. A new route fails
 * until it is gated or inventoried with a reason.
 *
 * A gate call inside a branch, a loop, a `catch` or a short-circuit (`if (false)`, `x && gate()`)
 * does not count, and neither does a file that keeps fewer calls than its decision asks for.
 *
 * What it does NOT see:
 * - that the gate runs before the other refusals, or after an early `return`: the
 *   `staff-gate-*.test.ts` suites of the API do;
 * - that it receives the right actor and subscription, or that its promise is awaited;
 * - for `SERVICE`, that the handler still calls that service, nor which of its functions calls
 *   the gate;
 * - whether a `READ`, a `NOT_REACHED` or a {@link FOLDERS_WITHOUT_AGREEMENT_SUBJECT} reason is
 *   true, nor a new act added to one of those folders;
 * - an admin route outside `routes/billing-<name>/admin`.
 */
export const agreementStaffGateDeclared: ApiStaticRule = {
    id: 'agreement-staff-gate-declared',
    origin: 'HOS-3586 (HOS-2211 D25, AC-10.3)',
    check: ({ tree }) => {
        const violations: string[] = [];
        const seen = new Set<string>();
        const adminFolders = new Set(
            tree
                .walk({ dir: `${API_SRC}/routes` })
                .flatMap((file) => /\/routes\/(billing[^/]*)\/admin\//.exec(file)?.[1] ?? [])
        );
        for (const folder of adminFolders)
            if (
                !(FOLDERS as readonly string[]).includes(folder) &&
                !(folder in FOLDERS_WITHOUT_AGREEMENT_SUBJECT)
            )
                violations.push(
                    `${API_SRC}/routes/${folder}/admin: new billing admin folder: add it to FOLDERS, or to FOLDERS_WITHOUT_AGREEMENT_SUBJECT with a reason`
                );
        for (const folder of Object.keys(FOLDERS_WITHOUT_AGREEMENT_SUBJECT))
            if (!adminFolders.has(folder))
                violations.push(`${folder}: declared without agreement subject but has no admin`);
        for (const folder of FOLDERS) {
            for (const file of tree.walk({ dir: `${API_SRC}/routes/${folder}/admin` })) {
                if (!file.endsWith('.ts')) continue;
                const source = stripCommentsKeepUrls(tree.read(file));
                const starts = [
                    ...source.matchAll(/export const (\w+) = createAdmin(?:List)?Route\(/g)
                ];
                const gates = gateCalls(source);
                const calls = source.match(/\bcreateAdmin\w*Route\(/g)?.length ?? 0;
                if (calls !== starts.length)
                    violations.push(`${file}: an admin route is not declared as an export const`);
                starts.forEach((match, index) => {
                    const name = match[1] ?? '';
                    seen.add(name);
                    const end = starts[index + 1]?.index ?? source.length;
                    const slice = source.slice(match.index, end);
                    const gated = gates.some((at) => at > match.index && at < end);
                    const decision = AGREEMENT_STAFF_GATE_DECISIONS[name];
                    if (!decision) {
                        violations.push(
                            `${file}: ${name} has no agreement staff gate decision: call ${GATE}...) after its 404 and declare it`
                        );
                    } else if (decision.gate === 'HANDLER') {
                        if (!gated) violations.push(`${file}: ${name} must call ${GATE}...)`);
                    } else if (decision.gate === 'SERVICE') {
                        const needed = decision.calls ?? 1;
                        if (gateCalls(tree.read(decision.file)).length < needed)
                            violations.push(
                                `${decision.file}: must call ${GATE}...) for ${name}, unconditionally, ${needed} time(s)`
                            );
                    } else if (gated) {
                        violations.push(
                            `${file}: ${name} is gated but declared ${decision.gate}: update its decision`
                        );
                    } else if (decision.gate === 'NOT_REACHED') {
                        const { proof } = decision;
                        if (
                            proof &&
                            !stripCommentsKeepUrls(tree.read(proof.file)).includes(proof.code)
                        )
                            violations.push(
                                `${proof.file}: ${name} relies on \`${proof.code}\`, which is gone`
                            );
                    } else if (decision.gate === 'READ' && !/method: 'get'/.test(slice)) {
                        violations.push(`${file}: ${name} is declared READ but is not a GET`);
                    }
                });
            }
        }
        for (const name of Object.keys(AGREEMENT_STAFF_GATE_DECISIONS))
            if (!seen.has(name)) violations.push(`${name}: declared but no such admin route`);
        return violations;
    }
};
