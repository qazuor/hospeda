import { PermissionEnum } from '@repo/schemas';
import { screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/clientes/acuerdos/nuevo';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { agreementDetail } from './detail-fixture';

const state = vi.hoisted(() => ({ query: vi.fn(), wizard: vi.fn() }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <main>{children}</main>
}));
vi.mock('@/features/billing-agreements/hooks/useAgreements', () => ({ useAgreement: state.query }));
vi.mock('@/features/billing-agreements/components/wizard/AgreementWizardScreen', () => ({
    AgreementWizardScreen: (props: object) => {
        state.wizard(props);
        return <p>Wizard</p>;
    }
}));

const options = Route.options as unknown as {
    readonly component: ComponentType;
    readonly validateSearch: { parse: (search: unknown) => { fromAgreement?: string } };
};

/** Renders the route component over a raw URL search, parsed by the route itself. */
function open(search: unknown) {
    vi.spyOn(Route, 'useSearch').mockReturnValue(options.validateSearch.parse(search) as never);
    renderWithProviders(<options.component />);
}

beforeEach(() => {
    state.query.mockReset();
    state.wizard.mockReset();
});

describe('new agreement route', () => {
    it('opens the wizard with the terms of the agreement named in the URL', () => {
        const detail = agreementDetail();
        state.query.mockReturnValue({ data: detail });
        open({ fromAgreement: detail.agreementId });
        expect(screen.getByText('Wizard')).toBeVisible();
        expect(state.query).toHaveBeenCalledWith({ agreementId: detail.agreementId });
        expect(state.wizard).toHaveBeenCalledWith(
            expect.objectContaining({
                initialDraft: expect.objectContaining({
                    tradeName: detail.tradeName,
                    amountMinor: detail.versions[0]?.amountMinor,
                    customer: { kind: 'EXISTING', userId: detail.customer.userId }
                })
            })
        );
    });
    it('opens the empty wizard over an unusable id, without reading anything', () => {
        open({ fromAgreement: 'not-an-id' });
        expect(screen.getByText('Wizard')).toBeVisible();
        expect(state.query).not.toHaveBeenCalled();
        expect(state.wizard).toHaveBeenCalledWith({});
    });
});
