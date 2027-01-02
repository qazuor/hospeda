import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { ManualOverrideDialog } from '@/features/exchange-rates/components/ManualOverrideDialog';
import { HostTradeCategoriesSection } from '@/features/host-trade-categories/components/HostTradeCategoriesSection';
import { ClientCreateDialog } from '@/features/integrations/components/ClientCreateDialog';
import { PartnerTypesScreen } from '@/features/partner-types/components/PartnerTypesScreen';
import { CreateSponsorshipDialog } from '@/features/sponsorships/components/CreateSponsorshipDialog';
import { CreateSponsorshipPackageDialog } from '@/features/sponsorships/components/CreateSponsorshipPackageDialog';
import { fetchApi } from '@/lib/api/client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [
        PermissionEnum.PARTNER_TYPE_CREATE,
        PermissionEnum.HOST_TRADE_CATEGORY_CREATE,
        PermissionEnum.USER_READ_ALL
    ]
}));

const ID = '7b60b17e-4599-4b41-a3b9-c877fab7f473';
const submitRate = vi.fn().mockResolvedValue(undefined);

function renderEditor(editor: React.ReactNode) {
    vi.mocked(fetchApi).mockClear();
    vi.mocked(fetchApi).mockImplementation(async ({ path, method, schema }) => {
        const items = path.includes('/users/options?')
            ? [{ id: ID, label: 'Ana', slug: 'ana' }]
            : path.includes('/api/v1/admin/posts/options?')
              ? [{ id: ID, label: 'Nota de prueba' }]
              : path.includes('/sponsorship-levels?')
                ? [{ id: ID, name: 'Nivel uno', targetType: 'post' }]
                : path.includes('/host-trade-category-groups?')
                  ? [{ id: ID, slug: 'group', nameI18n: { es: 'Grupo' }, lifecycleState: 'ACTIVE' }]
                  : [];
        if (schema) {
            return {
                data: { items, pagination: { total: items.length, pageSize: 100 } }
            } as Awaited<ReturnType<typeof fetchApi>>;
        }
        return {
            data: {
                data:
                    method === 'POST'
                        ? { client: { id: ID, slug: 'test-client', name: 'Client' } }
                        : { items, pagination: { total: items.length } }
            }
        } as Awaited<ReturnType<typeof fetchApi>>;
    });
    render(
        <QueryClientProvider client={new QueryClient()}>
            <ToastProvider>{editor}</ToastProvider>
        </QueryClientProvider>
    );
}

function Editor() {
    const [open, setOpen] = useState(true);
    return (
        <CreateSponsorshipDialog
            open={open}
            onOpenChange={setOpen}
        />
    );
}

it.each(['cancel', 'escape'])('guards a sponsorship draft when dismissed via %s', (method) => {
    renderEditor(<Editor />);
    const slug = screen.getByLabelText('Slug (opcional)');
    fireEvent.change(slug, { target: { value: 'my-draft' } });
    if (method === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
    else fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Cambios sin guardar');
    fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
    expect(slug).toHaveValue('my-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar y salir' }));
    expect(screen.queryByRole('dialog')).toBeNull();
});

function EditableDialog({ kind }: { readonly kind: 'package' | 'rate' | 'client' }) {
    const [open, setOpen] = useState(true);
    if (kind === 'package')
        return (
            <CreateSponsorshipPackageDialog
                open={open}
                onOpenChange={setOpen}
            />
        );
    if (kind === 'rate')
        return (
            <ManualOverrideDialog
                open={open}
                onOpenChange={setOpen}
                onSubmit={submitRate}
            />
        );
    return (
        <ClientCreateDialog
            open={open}
            onOpenChange={setOpen}
            onCreated={() => undefined}
        />
    );
}

function change(selector: string, value: string) {
    const input = screen.getByRole('dialog').querySelector(selector);
    if (!input) throw new Error(`Missing field: ${selector}`);
    fireEvent.change(input, { target: { value } });
}

async function selectOption(label: RegExp, option: string) {
    fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: option }));
}

async function expectClosed(endpoint?: string) {
    await waitFor(() => {
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    if (endpoint)
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({ path: `/api/v1/admin/${endpoint}`, method: 'POST' })
        );
}

it('closes after saving a sponsorship without asking to discard', async () => {
    renderEditor(<Editor />);
    fireEvent.click(screen.getByRole('combobox', { name: /Patrocinador/ }));
    fireEvent.click(await screen.findByText('Ana'));
    await selectOption(/Nivel/, 'Nivel uno');
    fireEvent.click(screen.getByRole('combobox', { name: 'Publicación' }));
    fireEvent.click(await screen.findByText('Nota de prueba'));
    change('#cs-starts', '2025-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Crear patrocinio' }));
    await expectClosed('sponsorships');
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: '/api/v1/admin/sponsorships',
            method: 'POST',
            body: expect.objectContaining({ targetType: 'post', targetId: ID })
        })
    );
});

it('closes after saving a sponsorship package without asking to discard', async () => {
    renderEditor(<EditableDialog kind="package" />);
    change('#cp-name', 'Test package');
    change('#cp-price', '100');
    fireEvent.click(screen.getByRole('button', { name: 'Crear paquete' }));
    await expectClosed('sponsorship-packages');
});

it('closes after saving a manual rate without asking to discard', async () => {
    renderEditor(<EditableDialog kind="rate" />);
    change('#rate', '1234');
    const form = screen.getByRole('dialog').querySelector('form');
    if (!form) throw new Error('Missing rate form');
    fireEvent.submit(form);
    await expectClosed();
    expect(submitRate).toHaveBeenCalledWith(expect.objectContaining({ rate: 1234 }));
});

it('closes after saving an integration client without asking to discard', async () => {
    renderEditor(<EditableDialog kind="client" />);
    change('#integration-slug', 'test-client');
    change('#integration-name', 'Test client');
    fireEvent.click(screen.getByTestId('integration-create-submit'));
    await expectClosed('integrations/clients');
});

it('closes after saving a partner type without asking to discard', async () => {
    renderEditor(<PartnerTypesScreen />);
    fireEvent.click(screen.getByTestId('partner-type-add'));
    change('#partner-type-slug', 'test-partner');
    change('#field-nameI18n-es', 'Test partner');
    change('#field-nameI18n-en', 'Test partner');
    change('#field-nameI18n-pt', 'Parceiro de teste');
    fireEvent.click(screen.getByTestId('partner-type-save'));
    await expectClosed('partner-types');
});

it('closes after saving a trade category without asking to discard', async () => {
    renderEditor(<HostTradeCategoriesSection />);
    await screen.findByRole('option', { name: 'Grupo' });
    fireEvent.click(screen.getByTestId('category-add'));
    change('#category-slug', 'test-trade');
    change('#field-nameI18n-es', 'Test trade');
    change('#category-group', ID);
    fireEvent.click(screen.getByTestId('category-save'));
    await expectClosed('host-trade-categories');
});
