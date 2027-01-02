import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
    EMPTY_USAGE_FILTERS,
    UsageFilters
} from '@/routes/_authed/clientes/oficios/usos/-components/UsageFilters';
import { renderWithProviders } from '../helpers/render-with-providers';

const id = 'be7aa24c-8e7b-4c08-93c9-748b552bd003';

vi.mock('@/lib/api/client', () => ({
    fetchApi: vi.fn(async ({ path }: { readonly path: string }) => ({
        data:
            path === '/api/v1/admin/entity-refs/resolve'
                ? {
                      refs: [
                          {
                              type: 'hostTrade',
                              id,
                              status: 'ok',
                              name: 'Plomería López',
                              context: []
                          }
                      ]
                  }
                : { items: [{ id, label: 'Plomería López' }] }
    }))
}));

it('chooses the named provider and restores its label with only the persisted ID', async () => {
    const onChange = vi.fn();
    const view = renderWithProviders(
        <UsageFilters
            value={EMPTY_USAGE_FILTERS}
            onChange={onChange}
        />
    );
    fireEvent.click(screen.getByRole('combobox', { name: /filters\.provider|Proveedor/ }));
    fireEvent.click(await screen.findByText('Plomería López'));
    expect(onChange).toHaveBeenCalledWith({ ...EMPTY_USAGE_FILTERS, hostTradeId: id });
    view.unmount();
    renderWithProviders(
        <UsageFilters
            value={{ ...EMPTY_USAGE_FILTERS, hostTradeId: id }}
            onChange={onChange}
        />
    );
    expect(await screen.findByText('Plomería López')).toBeVisible();
    expect(screen.queryByText(id)).not.toBeInTheDocument();
});
