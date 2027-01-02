import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DisableExternalReputationButton } from '@/features/listing/components/DisableExternalReputationButton';
import { fetchApi } from '@/lib/api/client';

const current = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: (permission: string) => current.permissions.includes(permission)
}));

const id = '8bddaf3b-a558-4deb-9acf-9dd1cfdd98a1';
const action = 'Ocultar reputación externa';
const targets = [
    ['alojamientos', 'accommodations', 'ACCOMMODATION_UPDATE_ANY'],
    ['comer-y-salir', 'venues', 'VENUE_EDIT_ALL'],
    ['experiencias', 'experiences', 'EXPERIENCE_EDIT_ALL']
] as const;

function mount(collection: (typeof targets)[number][1], permission: PermissionEnum) {
    const client = new QueryClient();
    return render(
        <QueryClientProvider client={client}>
            <DisableExternalReputationButton
                entityName="Cabaña Pepe"
                collection={collection}
                id={id}
                permission={permission}
            />
        </QueryClientProvider>
    );
}

function open() {
    fireEvent.click(screen.getByRole('button', { name: action }));
    const dialog = within(screen.getByRole('alertdialog'));
    expect(
        dialog.getByText(
            'Se ocultan el enlace y las reseñas externas. Sólo el dueño de la ficha puede volver a mostrarlas'
        )
    ).toBeVisible();
    return dialog.getByRole('button', { name: 'Confirmar ocultación' });
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    current.permissions = [];
});

it.each(
    targets
)('wires %s to the right permission and audited endpoint', async (segment, collection, key) => {
    const source = readFileSync(
        resolve(__dirname, `../../../src/routes/_authed/catalogo/${segment}/$id.tsx`),
        'utf8'
    );
    expect(source.match(/<DisableExternalReputationButton\b[^>]*>/)?.[0]).toEqual(
        expect.stringMatching(
            new RegExp(
                `collection="${collection}"[\\s\\S]*permission=\\{PermissionEnum\\.${key}\\}`
            )
        )
    );
    const permission = PermissionEnum[key];
    current.permissions = [PermissionEnum.VENUE_VIEW_ALL];
    const hidden = mount(collection, permission);
    expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
    hidden.unmount();
    current.permissions = [permission];
    vi.mocked(fetchApi).mockResolvedValue({ status: 200, data: { disabled: 2 } });
    mount(collection, permission);
    const confirm = open();
    expect(fetchApi).not.toHaveBeenCalled();
    act(() => {
        confirm.click();
        confirm.click();
    });
    expect(
        await screen.findByText('Reputación externa oculta. Fuentes procesadas: 2')
    ).toBeVisible();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            method: 'POST',
            path: `/api/v1/admin/${collection}/${id}/external-reputation/disable`
        })
    );
});

it('shows a visible error, then reports zero without claiming a change', async () => {
    const permission = PermissionEnum.ACCOMMODATION_UPDATE_ANY;
    current.permissions = [permission];
    vi.mocked(fetchApi)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ status: 200, data: { disabled: 0 } });
    mount('accommodations', permission);
    fireEvent.click(open());
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'No se pudo ocultar la reputación externa'
    );
    const confirm = screen.getByRole('button', { name: 'Confirmar ocultación' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(await screen.findByText('Esta ficha no tenía reputación externa visible')).toBeVisible();
});

it('names the listing in the confirmation', () => {
    current.permissions = [PermissionEnum.ACCOMMODATION_UPDATE_ANY];
    mount('accommodations', PermissionEnum.ACCOMMODATION_UPDATE_ANY);
    open();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Cabaña Pepe');
});
