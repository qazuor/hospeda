/** Failing fixtures for each predicate of `agreement-staff-gate-declared` (HOS-3586, AC-10.3). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSourceTree } from '../api-static-guards/core';
import {
    AGREEMENT_STAFF_GATE_DECISIONS,
    agreementStaffGateDeclared
} from '../api-static-guards/rules-agreement-staff-gate';

const ROOT = resolve(import.meta.dirname, '../..');
const ADMIN = 'apps/api/src/routes/billing-subscription/admin';
const REVOCATION = 'packages/service-core/src/services/billing/subscription/revocation-reading.ts';
const SERVICES = 'packages/service-core/src/services/billing/subscription';
const CALL = 'assertAgreementStaffAccess({ actor, subject: found.row });';

const check = (overrides: ReadonlyMap<string, string | null> = new Map()) =>
    agreementStaffGateDeclared.check({ tree: createSourceTree({ root: ROOT, overrides }) });
const source = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');
const route = (name: string, body = '') =>
    `export const ${name} = createAdminRoute({\n    method: 'post',\n    handler: () => { ${body} }\n});\n`;

describe('agreement-staff-gate-declared', () => {
    it('is clean over the real routes', () => {
        expect(check()).toEqual([]);
    });

    it.each([
        'billing-subscription',
        'billing-refund',
        'billing-reconciliation',
        'billing-permanent-grant',
        'billing-plan-migration'
    ])('fails when a new admin write is added to %s without a decision', (folder) => {
        const file = `apps/api/src/routes/${folder}/admin/new.ts`;

        const violations = check(new Map([[file, route('adminBrandNewRoute')]]));

        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('adminBrandNewRoute has no agreement staff gate decision');
    });

    it('fails when an admin route is not an exported declaration', () => {
        const text = route('adminBrandNewRoute').replace('export const', 'const');

        expect(check(new Map([[`${ADMIN}/new.ts`, text]]))).toEqual([
            `${ADMIN}/new.ts: an admin route is not declared as an export const`
        ]);
    });

    it.each([
        ['cancellation.ts', 0, 'adminSubscriptionCancellationPreviewRoute'],
        ['cancellation.ts', 1, 'adminCancelSubscriptionRoute'],
        ['plan-change.ts', 0, 'adminPlanChangeOptionsRoute'],
        ['plan-change.ts', 1, 'adminPlanChangeRoute']
    ])('fails when %s loses its gate number %i', (name, lost, routeName) => {
        const file = `${ADMIN}/${name}`;
        const [head, middle, tail, ...rest] = source(file).split(CALL);
        expect(rest).toEqual([]);
        const without =
            lost === 0 ? `${head}${middle}${CALL}${tail}` : `${head}${CALL}${middle}${tail}`;

        const violations = check(new Map([[file, without]]));

        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain(`${routeName} must call`);
    });

    it('does not take a commented call for a gate', () => {
        const file = `${ADMIN}/cancellation.ts`;
        const commented = source(file).replaceAll(CALL, `// ${CALL}`);

        expect(check(new Map([[file, commented]]))).toHaveLength(2);
    });

    it('fails for the preview and the act when the revocation service loses the gate', () => {
        const without = source(REVOCATION).replace(/assertAgreementStaffAccess\(/g, 'skip(');

        expect(check(new Map([[REVOCATION, without]]))).toHaveLength(2);
    });

    it.each([
        ['courtesy.ts', 'adminRevokeCourtesyRoute'],
        ['courtesy-revoke-preview.ts', 'adminCourtesyRevokePreviewRoute']
    ])('fails when %s loses its only gate', (name, routeName) => {
        const file = `${ADMIN}/${name}`;

        expect(check(new Map([[file, source(file).replace(CALL, '')]]))).toEqual([
            `${file}: ${routeName} must call assertAgreementStaffAccess(...)`
        ]);
    });

    it.each([
        [`${ADMIN}/courtesy-grant.ts`, 2],
        [`${ADMIN}/pause.ts`, 3],
        [`${SERVICES}/register-manual-payment.service.ts`, 2],
        [`${SERVICES}/declare-manual-unpaid.service.ts`, 2],
        [`${SERVICES}/register-late-manual-payment.service.ts`, 2],
        [`${SERVICES}/register-unallocated-manual-payment.service.ts`, 2]
    ])('fails for every route that relies on %s when it loses the gate', (file, routes) => {
        const without = source(file).replace(/assertAgreementStaffAccess\(/g, 'skip(');

        expect(check(new Map([[file, without]]))).toHaveLength(routes);
    });

    it.each([
        'packages/service-core/src/services/billing/refund/confirm-refund.service.ts',
        'packages/service-core/src/services/billing/refund/decline-refund.service.ts',
        'packages/service-core/src/services/billing/refund/retry-refund-provider-calls.service.ts',
        'packages/service-core/src/services/billing/refund/settle-external-refund.service.ts',
        'packages/service-core/src/services/billing/refund/settle-refund-remainder.service.ts',
        'packages/service-core/src/services/billing/payment/settle-external-charge.service.ts',
        'packages/service-core/src/services/billing/reconciliation/lift-reconciliation-mark-by-admin.service.ts'
    ])('fails when the refund or mark service %s loses its gate', (file) => {
        const without = source(file).replace(
            /assertAgreementStaffAccess(?:ForSubscription)?\(/g,
            'skip('
        );

        expect(check(new Map([[file, without]]))).toHaveLength(1);
    });

    it('fails when a billing admin folder is new, whatever its routes do', () => {
        const file = 'apps/api/src/routes/billing-brand-new/admin/act.ts';

        const violations = check(new Map([[file, route('adminBrandNewRoute')]]));

        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('routes/billing-brand-new/admin: new billing admin folder');
    });

    it('fails when a folder declared without agreement subject is gone', () => {
        const removed = new Map([['apps/api/src/routes/billing-referral/admin', null]]);

        expect(check(removed)).toEqual([
            'billing-referral: declared without agreement subject but has no admin'
        ]);
    });

    it.each([
        ['if (false) ', ''],
        ['if (enabled) { ', ' }'],
        ['enabled && (', ')'],
        ['enabled ? undefined : ', ''],
        ['for (const _ of []) { ', ' }']
    ])('does not take a gate behind a condition for a gate: %s', (before, after) => {
        const file = `${ADMIN}/courtesy.ts`;
        const skipped = source(file).replace(CALL, `${before}${CALL.slice(0, -1)}${after};`);

        expect(check(new Map([[file, skipped]]))).toEqual([
            `${file}: adminRevokeCourtesyRoute must call assertAgreementStaffAccess(...)`
        ]);
    });

    it.each([0, 1])('fails when the remainder settlement loses its gate number %i', (lost) => {
        const file =
            'packages/service-core/src/services/billing/refund/settle-refund-remainder.service.ts';
        const call = 'await assertAgreementStaffAccessForSubscription(';
        const parts = source(file).split(call);
        expect(parts).toHaveLength(3);
        const without =
            lost === 0
                ? `${parts[0]}await skip(${parts[1]}${call}${parts[2]}`
                : `${parts[0]}${call}${parts[1]}await skip(${parts[2]}`;

        const violations = check(new Map([[file, without]]));

        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('for adminSettleRefundRemainderRoute');
    });

    it.each([
        [
            'packages/service-core/src/services/billing/grant/permanent-grant-s13.ts',
            'throw permanentGrantVerticalInAgreement()',
            4
        ],
        [
            'packages/service-core/src/services/billing/plan-migration/plan-migration-cohort.ts',
            "ne(subscriptions.paymentMethod, 'AGREEMENT')",
            3
        ]
    ])('fails when %s no longer keeps agreement rows out', (file, code, routes) => {
        const violations = check(new Map([[file, source(file).replace(code, '')]]));

        expect(violations).toHaveLength(routes);
        expect(violations[0]).toContain('which is gone');
    });

    it('fails when a read route is gated without updating its decision', () => {
        const name = 'adminListSubscriptionsRoute';

        const violations = check(
            new Map([
                [
                    'apps/api/src/routes/billing-subscription/admin/list-subscriptions.ts',
                    route(name, CALL)
                ]
            ])
        );

        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('is gated but declared READ');
    });

    it('fails when a route declared as a read becomes a write', () => {
        const file = `${ADMIN}/payments.ts`;

        expect(check(new Map([[file, route('adminSubscriptionPaymentsRoute')]]))).toEqual([
            `${file}: adminSubscriptionPaymentsRoute is declared READ but is not a GET`
        ]);
    });

    it('fails when a declared route is gone', () => {
        expect(check(new Map([[`${ADMIN}/payments.ts`, '']]))).toEqual([
            'adminSubscriptionPaymentsRoute: declared but no such admin route'
        ]);
    });

    it('declares as gated every act and preview of the subscription routes', () => {
        const gated = Object.entries(AGREEMENT_STAFF_GATE_DECISIONS)
            .filter(([, decision]) => decision.gate === 'HANDLER' || decision.gate === 'SERVICE')
            .map(([name]) => name);

        expect(gated.sort()).toEqual([
            'adminCancelSubscriptionRoute',
            'adminConfirmRefundRoute',
            'adminCourtesyGrantPreviewRoute',
            'adminCourtesyRevokePreviewRoute',
            'adminDeclareManualUnpaidRoute',
            'adminDeclineRefundRoute',
            'adminGrantCourtesyRoute',
            'adminLateManualPaymentPreviewRoute',
            'adminLiftReconciliationMarkRoute',
            'adminManualPaymentRegistrationPreviewRoute',
            'adminManualUnpaidPreviewRoute',
            'adminPauseSubscriptionRoute',
            'adminPlanChangeOptionsRoute',
            'adminPlanChangeRoute',
            'adminRegisterLateManualPaymentRoute',
            'adminRegisterManualPaymentRoute',
            'adminRegisterUnallocatedManualPaymentRoute',
            'adminResumeSubscriptionRoute',
            'adminRetryRefundProviderCallsRoute',
            'adminRevokeCourtesyRoute',
            'adminRevokeSubscriptionRoute',
            'adminSettleExternalChargeRoute',
            'adminSettleExternalRefundRoute',
            'adminSettleRefundRemainderRoute',
            'adminSubscriptionCancellationPreviewRoute',
            'adminSubscriptionPausePreviewRoute',
            'adminSubscriptionRevocationPreviewRoute',
            'adminUnallocatedManualPaymentPreviewRoute'
        ]);
    });
});
