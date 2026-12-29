import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/ia/credenciales';
import { expectDraftIsGuarded } from '../../../helpers/expect-draft-is-guarded';
import { renderWithProviders } from '../../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>
}));

const TYPED = 'typed-placeholder-value';
const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;

async function openDialog(name: string) {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<Page />);
    const open = async () => user.click(await screen.findByRole('button', { name }));
    await open();
    await screen.findByRole('dialog');
    return { user, open };
}

describe('AI credential dialogs with unsaved data', () => {
    beforeEach(() => {
        vi.mocked(fetchApi).mockReset();
        vi.mocked(fetchApi).mockImplementation(async ({ method }) => {
            const credential = {
                id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
                providerId: 'openai',
                label: 'Producción',
                metadata: { models: ['gpt-4o'] },
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
                deletedAt: null
            };
            return {
                data: { data: (method ?? 'GET') === 'GET' ? { items: [credential] } : credential }
            } as Awaited<ReturnType<typeof fetchApi>>;
        });
    });

    it('rotate: asks without showing the key, and forgets it once discarded', async () => {
        const { user, open } = await openDialog('Rotar clave');
        const field = () => screen.getByLabelText('Nueva API Key');
        await user.type(field(), TYPED);
        await expectDraftIsGuarded({ user, field, value: TYPED, cancelName: 'Cancelar' });
        await open();
        expect(field()).toHaveValue('');
    });

    it('rotate: closes after saving without asking', async () => {
        const { user } = await openDialog('Rotar clave');
        await user.type(screen.getByLabelText('Nueva API Key'), TYPED);
        await user.click(screen.getByRole('button', { name: 'Rotar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('edit: asks for a changed label and closes directly when nothing changed', async () => {
        const { user, open } = await openDialog('Editar');
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await open();
        const field = () => screen.getByLabelText('Etiqueta');
        await user.clear(field());
        await user.type(field(), 'Pruebas');
        await expectDraftIsGuarded({ user, field, value: 'Pruebas', cancelName: 'Cancelar' });
        await open();
        expect(field()).toHaveValue('Producción');
    });

    it('edit: asks when only the enabled models changed', async () => {
        const { user } = await openDialog('Editar');
        const [model] = within(screen.getByRole('dialog')).getAllByRole('switch');
        await user.click(model as HTMLElement);
        await user.keyboard('{Escape}');
        expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    });

    it('edit: closes after saving without asking', async () => {
        const { user } = await openDialog('Editar');
        await user.type(screen.getByLabelText('Etiqueta'), ' 2');
        await user.click(screen.getByRole('button', { name: 'Guardar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('create: asks without showing the key, and forgets it once discarded', async () => {
        const { user, open } = await openDialog('Agregar proveedor');
        const chooseOpenAi = async () => {
            screen.getByRole('combobox').focus();
            await user.keyboard('{Enter}');
            await user.click(await screen.findByRole('option', { name: 'OpenAI (GPT)' }));
        };
        await chooseOpenAi();
        const field = () => screen.getByLabelText('API Key');
        await user.type(field(), TYPED);
        await expectDraftIsGuarded({ user, field, value: TYPED, cancelName: 'Cancelar' });
        await open();
        expect(screen.queryByLabelText('API Key')).not.toBeInTheDocument();
        await chooseOpenAi();
        expect(field()).toHaveValue('');
    }, 20_000);

    it('create: closes after saving without asking', async () => {
        const { user } = await openDialog('Agregar proveedor');
        screen.getByRole('combobox').focus();
        await user.keyboard('{Enter}');
        await user.click(await screen.findByRole('option', { name: 'OpenAI (GPT)' }));
        await user.type(screen.getByLabelText('API Key'), TYPED);
        await user.click(screen.getByRole('button', { name: 'Crear' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('delete: Cancel closes without asking and deletes nothing', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Page />);
        await screen.findByRole('button', { name: 'Editar' });
        const trigger = screen.getByTestId('icon-DeleteIcon').closest('button');
        await user.click(trigger as HTMLElement);
        await user.click(await screen.findByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(fetchApi).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }));
    });
});
