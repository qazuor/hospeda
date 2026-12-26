/**
 * @file rules-agreement-staff-gate.ts
 * @description api static guard of the agreement staff gate (HOS-2211 D25, AC-10.3).
 */

import { API_SRC, type ApiStaticRule, stripCommentsKeepUrls } from './core.js';

/** The admin route folders whose subject can be a commercial agreement row. */
const FOLDERS = ['billing-subscription', 'billing-refund', 'billing-reconciliation'] as const;
const GATE = 'assertAgreementStaffAccess(';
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
    /** Must be gated and is not yet: the leaf that owes it. */
    | { readonly gate: 'PENDING'; readonly leaf: string };

const HANDLER: StaffGateDecision = { gate: 'HANDLER' };
const COURTESY_PAUSE_MANUAL: StaffGateDecision = { gate: 'PENDING', leaf: 'A2.68' };
const REFUND_MARK: StaffGateDecision = { gate: 'PENDING', leaf: 'A2.55' };
const read = (why: string): StaffGateDecision => ({ gate: 'READ', why });

/** One decision per admin route of {@link FOLDERS}, keyed by its exported name. */
export const AGREEMENT_STAFF_GATE_DECISIONS: Readonly<Record<string, StaffGateDecision>> = {
    adminSubscriptionCancellationPreviewRoute: HANDLER,
    adminCancelSubscriptionRoute: HANDLER,
    adminPlanChangeOptionsRoute: HANDLER,
    adminPlanChangeRoute: HANDLER,
    adminSubscriptionRevocationPreviewRoute: { gate: 'SERVICE', file: REVOCATION_SERVICE },
    adminRevokeSubscriptionRoute: { gate: 'SERVICE', file: REVOCATION_SERVICE },

    adminCourtesyGrantPreviewRoute: COURTESY_PAUSE_MANUAL,
    adminGrantCourtesyRoute: COURTESY_PAUSE_MANUAL,
    adminCourtesyRevokePreviewRoute: COURTESY_PAUSE_MANUAL,
    adminRevokeCourtesyRoute: COURTESY_PAUSE_MANUAL,
    adminSubscriptionPausePreviewRoute: COURTESY_PAUSE_MANUAL,
    adminPauseSubscriptionRoute: COURTESY_PAUSE_MANUAL,
    adminResumeSubscriptionRoute: COURTESY_PAUSE_MANUAL,
    adminManualPaymentRegistrationPreviewRoute: COURTESY_PAUSE_MANUAL,
    adminRegisterManualPaymentRoute: COURTESY_PAUSE_MANUAL,
    adminManualUnpaidPreviewRoute: COURTESY_PAUSE_MANUAL,
    adminDeclareManualUnpaidRoute: COURTESY_PAUSE_MANUAL,
    adminLateManualPaymentPreviewRoute: COURTESY_PAUSE_MANUAL,
    adminRegisterLateManualPaymentRoute: COURTESY_PAUSE_MANUAL,
    adminUnallocatedManualPaymentPreviewRoute: COURTESY_PAUSE_MANUAL,
    adminRegisterUnallocatedManualPaymentRoute: COURTESY_PAUSE_MANUAL,

    adminSettleRefundRemainderRoute: REFUND_MARK,
    adminSettleExternalChargeRoute: REFUND_MARK,
    adminSettleExternalRefundRoute: REFUND_MARK,
    adminDeclineRefundRoute: REFUND_MARK,
    adminRetryRefundProviderCallsRoute: REFUND_MARK,
    adminConfirmRefundRoute: REFUND_MARK,
    adminLiftReconciliationMarkRoute: REFUND_MARK,

    adminListSubscriptionsRoute: read('the admin list shows agreement rows (AC-10.1)'),
    adminSubscriptionOverviewRoute: read('the admin detail is not gated (AC-10.3)'),
    adminInspectSubscriptionRoute: read('the admin detail is not gated (AC-10.3)'),
    adminSubscriptionPaymentsRoute: read('payment history of the detail'),
    adminSubscriptionOpenRefundsRoute: read('open refunds of the detail'),
    adminListManualPaymentsRoute: read('installment list of the detail'),
    adminListStuckRefundsRoute: read('refund listing'),
    adminListProposedRefundsRoute: read('refund listing'),
    listReconciliationMarksRoute: read('mark listing (AC-10.3)'),
    readReconciliationMarkEventsRoute: read('history of one mark')
};

/**
 * Every admin route on a subscription, refund or reconciliation mark has a decision about the
 * agreement staff gate, and the gated ones call `assertAgreementStaffAccess`. A new route fails
 * until it is gated or inventoried with a reason.
 *
 * What it does NOT see:
 * - that the gate runs before the other refusals: `staff-gate-subscriptions.test.ts` (API) does;
 * - for `SERVICE`, that the handler still calls that service;
 * - whether a `READ` reason is true;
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
                    const gated = slice.includes(GATE);
                    const decision = AGREEMENT_STAFF_GATE_DECISIONS[name];
                    if (!decision) {
                        violations.push(
                            `${file}: ${name} has no agreement staff gate decision: call ${GATE}...) after its 404 and declare it`
                        );
                    } else if (decision.gate === 'HANDLER') {
                        if (!gated) violations.push(`${file}: ${name} must call ${GATE}...)`);
                    } else if (decision.gate === 'SERVICE') {
                        if (!stripCommentsKeepUrls(tree.read(decision.file)).includes(GATE))
                            violations.push(`${decision.file}: must call ${GATE}...) for ${name}`);
                    } else if (gated) {
                        violations.push(
                            `${file}: ${name} is gated but declared ${decision.gate}: update its decision`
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
