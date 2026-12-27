/**
 * @file rules-agreement-staff-gate.ts
 * @description api static guard of the agreement staff gate (HOS-2211 D25, AC-10.3).
 */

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
const GATE = 'assertAgreementStaffAccess(';
const GATE_BY_SUBSCRIPTION = 'assertAgreementStaffAccessForSubscription(';

/** Whether a source slice reaches the gate, directly or through the subscription helper. */
function callsGate(source: string): boolean {
    return source.includes(GATE) || source.includes(GATE_BY_SUBSCRIPTION);
}
const REVOCATION_SERVICE =
    'packages/service-core/src/services/billing/subscription/revocation-reading.ts';

/** What was decided about one admin route. */
export type StaffGateDecision =
    /** The handler itself calls the gate. */
    | { readonly gate: 'HANDLER' }
    /** The service or helper the handler calls runs the gate at its first lookup. */
    | { readonly gate: 'SERVICE'; readonly file: string }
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
    adminLateManualPaymentPreviewRoute: service('register-late-manual-payment'),
    adminRegisterLateManualPaymentRoute: service('register-late-manual-payment'),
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

    adminSettleRefundRemainderRoute: refundService('settle-refund-remainder'),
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
 * What it does NOT see:
 * - that the gate runs before the other refusals: `staff-gate-subscriptions.test.ts` (API) does;
 * - for `SERVICE`, that the handler still calls that service;
 * - whether a `READ` or a `NOT_REACHED` reason is true;
 * - a new route folder outside {@link FOLDERS}.
 */
export const agreementStaffGateDeclared: ApiStaticRule = {
    id: 'agreement-staff-gate-declared',
    origin: 'HOS-3586 (HOS-2211 D25, AC-10.3)',
    check: ({ tree }) => {
        const violations: string[] = [];
        const seen = new Set<string>();
        for (const folder of FOLDERS) {
            for (const file of tree.walk({ dir: `${API_SRC}/routes/${folder}/admin` })) {
                if (!file.endsWith('.ts')) continue;
                const source = stripCommentsKeepUrls(tree.read(file));
                const starts = [
                    ...source.matchAll(/export const (\w+) = createAdmin(?:List)?Route\(/g)
                ];
                const calls = source.match(/\bcreateAdmin\w*Route\(/g)?.length ?? 0;
                if (calls !== starts.length)
                    violations.push(`${file}: an admin route is not declared as an export const`);
                starts.forEach((match, index) => {
                    const name = match[1] ?? '';
                    seen.add(name);
                    const slice = source.slice(match.index, starts[index + 1]?.index);
                    const gated = callsGate(slice);
                    const decision = AGREEMENT_STAFF_GATE_DECISIONS[name];
                    if (!decision) {
                        violations.push(
                            `${file}: ${name} has no agreement staff gate decision: call ${GATE}...) after its 404 and declare it`
                        );
                    } else if (decision.gate === 'HANDLER') {
                        if (!gated) violations.push(`${file}: ${name} must call ${GATE}...)`);
                    } else if (decision.gate === 'SERVICE') {
                        if (!callsGate(stripCommentsKeepUrls(tree.read(decision.file))))
                            violations.push(`${decision.file}: must call ${GATE}...) for ${name}`);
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
