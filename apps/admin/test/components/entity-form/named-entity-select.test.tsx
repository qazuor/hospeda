import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { NamedEntitySelectField } from '@/components/entity-form/fields/entity-selects/NamedEntitySelectField';
import { adminFetch } from '@/lib/api/admin-fetch';

vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
const network = vi.mocked(adminFetch);
const id = 'ab000000-0000-4000-8000-000000000001';

beforeEach(() => network.mockReset());

it.each([
    ['post', 'posts', 'Notas del litoral'],
    ['venue', 'venues', 'Bar del litoral'],
    ['experience', 'experiences', 'Kayak del litoral'],
    ['hostTrade', 'host-trades', 'Plomería del litoral']
] as const)('searches and selects by name for %s', async (kind, endpoint, label) => {
    network.mockImplementation(async (request) => {
        const isSearch = String(request?.url).endsWith(
            `/api/v1/admin/${endpoint}/options?q=litoral&limit=20`
        );
        return new Response(
            JSON.stringify({
                success: true,
                data: { items: isSearch ? [{ id, label, slug: 'litoral' }] : [] }
            })
        );
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onChange = vi.fn();
    const { container } = render(
        <QueryClientProvider client={client}>
            <NamedEntitySelectField
                kind={kind}
                config={{ id: 'target', label: 'Ficha', type: FieldTypeEnum.ENTITY_SELECT }}
                onChange={onChange}
            />
        </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.change(await screen.findByPlaceholderText(/Buscar elementos/i), {
        target: { value: 'litoral' }
    });
    fireEvent.click(await screen.findByText(label));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(id));
    expect(container.textContent).not.toContain(id);
});
