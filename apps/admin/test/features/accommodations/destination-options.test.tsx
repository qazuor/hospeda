import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { DestinationSelectFieldProps } from '@/components/entity-form/fields/entity-selects/DestinationSelectField';
import { DestinationSelectField } from '@/components/entity-form/fields/entity-selects/DestinationSelectField';
import { createAccommodationMinimalCreateConfig } from '@/features/accommodations/config/accommodation-minimal-create.config';
import { createBasicInfoConsolidatedSection } from '@/features/accommodations/config/sections/basic-info.consolidated';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

it('finds destination 140 from the server in the accommodation forms', async () => {
    const t = (key: string) => key;
    const edit = createBasicInfoConsolidatedSection(t, []).fields.find(
        ({ id }) => id === 'destinationId'
    );
    expect(edit?.typeConfig).toMatchObject({ searchMode: 'server' });
    const create = createAccommodationMinimalCreateConfig(t, [], { includeOwner: false });
    const field = create.sections
        .flatMap(({ fields }) => fields)
        .find(({ id }) => id === 'destinationId');
    if (!field) throw new Error('Missing destination field');

    const places = Array.from({ length: 150 }, (_, offset) => ({
        id: String(offset + 1),
        label: `Destino ${offset + 1}`,
        slug: `destino-${offset + 1}`
    }));
    fetchApi.mockImplementation(async ({ path }: { path: string }) => {
        const q = new URL(path, 'https://example.test').searchParams.get('q') ?? '';
        return {
            data: { data: { items: places.filter(({ label }) => label.includes(q)).slice(0, 20) } }
        };
    });
    const onChange = vi.fn();
    const config = field as DestinationSelectFieldProps['config'];
    render(
        <DestinationSelectField
            config={config}
            onChange={onChange}
        />
    );
    fireEvent.click(screen.getByRole('combobox'));
    const search = await screen.findByPlaceholderText(/buscar|search/i);
    fireEvent.change(search, { target: { value: 'tino 140' } });
    fireEvent.click(await screen.findByText('Destino 140'));
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: '/api/v1/admin/destinations/options?q=tino%20140&limit=20'
        })
    );
    expect(onChange).toHaveBeenCalledWith('140');
});
