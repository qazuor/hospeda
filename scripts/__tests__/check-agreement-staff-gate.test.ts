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
        'billing-reconciliation'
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

    it('fails when a pending route is gated without updating its decision', () => {
        const file = `${ADMIN}/courtesy.ts`;

        const violations = check(new Map([[file, route('adminRevokeCourtesyRoute', CALL)]]));

        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('is gated but declared PENDING');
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

    it('declares as gated exactly the six acts and previews of this phase', () => {
        const gated = Object.entries(AGREEMENT_STAFF_GATE_DECISIONS)
            .filter(([, decision]) => decision.gate === 'HANDLER' || decision.gate === 'SERVICE')
            .map(([name]) => name);

        expect(gated.sort()).toEqual([
            'adminCancelSubscriptionRoute',
            'adminPlanChangeOptionsRoute',
            'adminPlanChangeRoute',
            'adminRevokeSubscriptionRoute',
            'adminSubscriptionCancellationPreviewRoute',
            'adminSubscriptionRevocationPreviewRoute'
        ]);
    });
});
