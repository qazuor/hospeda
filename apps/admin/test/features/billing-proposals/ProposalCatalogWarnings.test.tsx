import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProposalCatalogWarnings } from '@/features/billing-proposals/components/builder/ProposalCatalogWarnings';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');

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
