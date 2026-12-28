/** HOS-3586 (D25, AC-10.3): who may act on an agreement row, whatever the route asked before. */
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { assertAgreementStaffAccess } from '../../../../src/services/billing/agreement/assert-agreement-staff-access';

const actorWith = (...permissions: PermissionEnum[]) => ({
    id: '00000000-0000-4000-8000-000000000093',
    roles: [],
    permissions
});
const plain = actorWith(
    PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
    PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN
);
const manager = actorWith(PermissionEnum.BILLING_MANAGE_AGREEMENTS);
const payer = { class: 'ACUERDO', payerSubscriptionId: null };
const child = {
    class: 'PRINCIPAL',
    payerSubscriptionId: '00000000-0000-4000-8000-000000000001'
};
const ordinary = { class: 'PRINCIPAL', payerSubscriptionId: null };

describe('assertAgreementStaffAccess', () => {
    it.each([
        ['payer', payer],
        ['child', child]
    ])('refuses the %s without the agreements permission, and gives no details', (_name, subject) => {
        let thrown: unknown;
        try {
            assertAgreementStaffAccess({ actor: plain, subject });
        } catch (error) {
            thrown = error;
        }

        expect(thrown).toMatchObject({
            code: 'FORBIDDEN',
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
        });
        expect((thrown as { details?: unknown }).details).toBeUndefined();
    });

    it.each([
        ['payer', payer],
        ['child', child]
    ])('lets the agreements permission reach the %s', (_name, subject) => {
        expect(() => assertAgreementStaffAccess({ actor: manager, subject })).not.toThrow();
    });

    it('asks nothing more for an ordinary subscription', () => {
        expect(() => assertAgreementStaffAccess({ actor: plain, subject: ordinary })).not.toThrow();
    });
});
