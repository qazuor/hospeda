import {
    type AdminAgreementEligibilityResponse,
    type AgreementLineInput,
    VerticalEnum
} from '@repo/schemas';
import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LinesStep } from '@/features/billing-agreements/components/wizard/LinesStep';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { PLAN, privatePlan, VERSION } from './private-plan-fixture';

vi.unmock('@/hooks/use-translations');
vi.mock('@/features/billing-agreements/hooks/usePrivatePlans', () => ({
    usePrivatePlans: () => ({
        data: { plans: [{ ...privatePlan, vertical: VerticalEnum.PARTNER }] },
        isSuccess: true,
        isFetchedAfterMount: true,
        isFetching: false
    })
}));
const next = vi.fn();
const eligibility: AdminAgreementEligibilityResponse = {
    accountLocale: 'es',
    claimed: true,
    hasPartnerProfile: false,
    currentAgreement: null,
    publicationBlock: null,
    warnings: [],
    blocking: []
};
function Harness({
    current = eligibility,
    prefilled = false,
    replacing = false
}: {
    current?: AdminAgreementEligibilityResponse | null;
    prefilled?: boolean;
    replacing?: boolean;
}) {
    const [lines, setLines] = useState<AgreementLineInput[]>([]);
    return (
        <LinesStep
            lines={lines}
            eligibility={current}
            active
            prefilled={prefilled}
            replacing={replacing}
            onChange={setLines}
            onNext={next}
        />
    );
}
beforeEach(() => next.mockReset());
describe('verticals step', () => {
    it('suggests Partner without a plan, warns without blocking about its missing profile and never readds a removed line', async () => {
        const view = renderWithProviders(<Harness />);
        expect(await screen.findByText(/Partner sugerido/)).toBeVisible();
        expect(screen.getByText(/todavía no tiene un perfil de Partner/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Elegí un plan'), { target: { value: VERSION } });
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: 'Quitar vertical' }));
        view.rerender(<Harness />);
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    });
    it('clears two unavailable rows that resolve in the same commit', () => {
        function TwoRows() {
            const [lines, setLines] = useState<AgreementLineInput[]>([
                { vertical: VerticalEnum.PARTNER, planVersionId: PLAN },
                { vertical: VerticalEnum.VENUE, planVersionId: PLAN }
            ]);
            return (
                <LinesStep
                    lines={lines}
                    eligibility={eligibility}
                    active
                    prefilled
                    onChange={setLines}
                    onNext={next}
                />
            );
        }
        renderWithProviders(<TwoRows />);
        for (const select of screen.getAllByLabelText('Elegí un plan'))
            expect(select).toHaveValue('');
        expect(screen.getAllByText('El plan cambió. Elegí su versión vigente.')).toHaveLength(2);
    });
    it('warns about the missing Partner profile for a customer without an account', () => {
        renderWithProviders(<Harness current={null} />);
        expect(screen.getByText(/todavía no tiene un perfil de Partner/)).toBeVisible();
    });
    it.each(['prefilled', 'replacing'] as const)('does not suggest Partner for %s', (mode) => {
        renderWithProviders(<Harness {...{ [mode]: true }} />);
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
    });
    it.each([
        'SUBSCRIPTION',
        'PERMANENT_GRANT'
    ] as const)('keeps warning verticals selectable with a link for %s', (kind) => {
        renderWithProviders(
            <Harness
                current={{
                    ...eligibility,
                    warnings: [
                        {
                            reason:
                                kind === 'SUBSCRIPTION'
                                    ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                                    : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                            serviceEndsAt: null,
                            row: {
                                kind,
                                id: PLAN,
                                vertical: VerticalEnum.PARTNER,
                                status: 'ACTIVE',
                                paymentMethod: kind === 'SUBSCRIPTION' ? 'CARD' : null
                            }
                        }
                    ]
                }}
            />
        );
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        const add = screen.getByRole('button', { name: /Agregar Partner/ });
        expect(add).toBeEnabled();
        expect(screen.getByRole('link')).toBeVisible();
        fireEvent.click(add);
        expect(screen.getByLabelText('Elegí un plan')).toBeVisible();
    });
    it('disables a server-declared hard refusal and displays its link', () => {
        renderWithProviders(
            <Harness
                current={{
                    ...eligibility,
                    blocking: [
                        {
                            kind: 'SUBSCRIPTION',
                            id: PLAN,
                            vertical: VerticalEnum.PARTNER,
                            status: 'ACTIVE',
                            paymentMethod: 'CARD'
                        }
                    ]
                }}
            />
        );
        expect(screen.getByRole('button', { name: /Agregar Partner/ })).toBeDisabled();
        expect(screen.getByRole('link')).toBeVisible();
    });
});
