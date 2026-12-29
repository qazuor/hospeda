import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ProposalCatalogWarnings } from '@/features/billing-proposals/components/builder/ProposalCatalogWarnings';
import { ProposalTermsSection } from '@/features/billing-proposals/components/builder/ProposalTermsSection';
import { proposalFormFromDetail } from '@/features/billing-proposals/lib/proposal-form-mapping';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { sendProposal } from './send-fixtures';

vi.unmock('@/hooks/use-translations');

it('explains an unavailable historical base without offering a silent refresh', () => {
    const refresh = vi.fn();
    const choose = vi.fn();
    renderWithProviders(
        <ProposalCatalogWarnings
            warnings={[]}
            baseUnavailable
            onRefresh={refresh}
            onChoosePlan={choose}
        />
    );
    expect(screen.getByRole('status')).toHaveTextContent('No pudimos recuperar el plan original');
    expect(
        screen.queryByRole('button', { name: 'Actualizar desde el catálogo' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Elegir otro plan' }));
    expect(choose).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
});

function TermsHarness() {
    const [form, setForm] = useState(() =>
        proposalFormFromDetail({
            detail: sendProposal,
            options: { verticals: [], cardAmountBounds: { floorMinor: 1, ceilingMinor: 100 } }
        })
    );
    return (
        <ProposalTermsSection
            form={form}
            onChange={setForm}
            currentConditionsText="Current conditions"
        />
    );
}

it('shows changed conditions but preserves the saved text until explicitly requested', () => {
    renderWithProviders(<TermsHarness />);
    expect(screen.getByLabelText('Condiciones')).toHaveValue('Terms');
    expect(screen.getByRole('status')).toHaveTextContent('Las condiciones cambiaron');
    fireEvent.click(screen.getByRole('button', { name: /Usar.*condiciones actuales/ }));
    expect(screen.getByLabelText('Condiciones')).toHaveValue('Current conditions');
});

it('does not refresh until clicked', () => {
    const refresh = vi.fn();
    renderWithProviders(
        <ProposalCatalogWarnings
            warnings={[{ code: 'PLAN_REPUBLISHED', path: 'lines.0' }]}
            onRefresh={refresh}
            onChoosePlan={vi.fn()}
        />
    );
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde el catálogo' }));
    expect(refresh).toHaveBeenCalledTimes(1);
});

it('requires confirmation before removing retired complements', () => {
    const refresh = vi.fn();
    renderWithProviders(
        <ProposalCatalogWarnings
            warnings={[{ code: 'COMPLEMENT_RETIRED', path: 'lines.0.complements.0' }]}
            onRefresh={refresh}
            onChoosePlan={vi.fn()}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde el catálogo' }));
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(refresh).toHaveBeenCalledTimes(1);
});

it('offers another plan rather than refreshing a retired plan', () => {
    const refresh = vi.fn();
    const choose = vi.fn();
    renderWithProviders(
        <ProposalCatalogWarnings
            warnings={[{ code: 'PLAN_RETIRED', path: 'lines.0' }]}
            onRefresh={refresh}
            onChoosePlan={choose}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Elegir otro plan' }));
    expect(choose).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
});

it('names republished and retired complements and describes their different outcomes before confirmation', () => {
    const refresh = vi.fn();
    renderWithProviders(
        <ProposalCatalogWarnings
            warnings={[{ code: 'COMPLEMENT_RETIRED', path: 'lines.0.complements.0' }]}
            complementChanges={[
                { id: 'old-addon', name: 'Extra seats', action: 'update', quantity: 3 },
                { id: 'retired', name: 'Retired help', action: 'remove', quantity: 2 }
            ]}
            onRefresh={refresh}
            onChoosePlan={vi.fn()}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde el catálogo' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Se actualizará «Extra seats»');
    expect(dialog).toHaveTextContent('cantidad (3) en una sola entrada');
    expect(dialog).toHaveTextContent('Se quitará «Retired help»');
    expect(dialog).not.toHaveTextContent('Se quitará «Extra seats»');
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde el catálogo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(refresh).toHaveBeenCalledOnce();
});
