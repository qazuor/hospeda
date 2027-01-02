import { PermissionEnum } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementReplacementScreen } from '@/features/billing-agreements/components/wizard/AgreementReplacementScreen';
import { agreementReplacementDraft } from '@/features/billing-agreements/lib/agreement-wizard-prefill';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { agreementDetail } from './detail-fixture';

const state = vi.hoisted(() => ({
    permissions: [] as PermissionEnum[],
    query: vi.fn(),
    wizard: vi.fn()
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/features/billing-agreements/hooks/useAgreements', () => ({ useAgreement: state.query }));
vi.mock('@/features/billing-agreements/components/wizard/AgreementWizardScreen', () => ({
    AgreementWizardScreen: (props: { initialDraft?: unknown }) => {
        state.wizard(props);
        return <p>Wizard</p>;
    }
}));
beforeEach(() => {
    state.query.mockReset();
    state.wizard.mockReset();
    state.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
});
describe('replacement handoff', () => {
    it('passes only editable terms from the permission-gated detail to the real wizard entry', () => {
        const detail = agreementDetail();
        state.query.mockReturnValue({ data: detail });
        renderWithProviders(<AgreementReplacementScreen agreementId={detail.agreementId} />);
        expect(screen.getByText('Wizard')).toBeVisible();
        expect(state.query).toHaveBeenCalledWith({ agreementId: detail.agreementId });
        expect(state.wizard).toHaveBeenCalledWith({
            initialDraft: agreementReplacementDraft({ detail }),
            initialCustomerName: detail.customer.displayName
        });
        expect(agreementReplacementDraft({ detail })).toMatchObject({
            tradeName: detail.tradeName,
            customer: { kind: 'EXISTING', userId: detail.customer.userId },
            lines: detail.versions[0]?.lines.map(({ vertical, planVersionId }) => ({
                vertical,
                planVersionId
            }))
        });
    });
    it('copies the active version, else the newest one', () => {
        const detail = agreementDetail();
        const base = detail.versions[0];
        if (!base) throw new Error('Missing version fixture');
        const version = (amountMinor: number, status: typeof base.status) => ({
            ...base,
            status,
            amountMinor
        });
        // The API answers newest first.
        detail.versions = [
            version(300, 'WITHDRAWN'),
            version(200, 'ACTIVE'),
            version(100, 'SUPERSEDED')
        ];
        expect(agreementReplacementDraft({ detail }).amountMinor).toBe(200);
        detail.versions = [version(300, 'WITHDRAWN'), version(100, 'ENDED')];
        expect(agreementReplacementDraft({ detail }).amountMinor).toBe(300);
    });
    it('performs no read and mounts no wizard without agreement permission', () => {
        state.permissions = [];
        renderWithProviders(<AgreementReplacementScreen agreementId="unread" />);
        expect(state.query).not.toHaveBeenCalled();
        expect(state.wizard).not.toHaveBeenCalled();
    });
});
