import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QrCodeTagManagerDialog } from '@/features/qr-codes/components/QrCodeTagManagerDialog';
import { fetchApi } from '@/lib/api/client';
import { expectDraftIsGuarded } from '../../helpers/expect-draft-is-guarded';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const TAG = {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'folletos',
    name: 'Folletos',
    color: null
};
const writes = () =>
    vi.mocked(fetchApi).mock.calls.filter(([input]) => (input.method ?? 'GET') !== 'GET');

async function openManager() {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(
        <QrCodeTagManagerDialog
            canCreate
            canUpdate
            canDelete
        />
    );
    const open = () => user.click(screen.getByRole('button', { name: 'Gestionar etiquetas' }));
    await open();
    await screen.findByDisplayValue('Folletos');
    return { user, open };
}

const newName = () => within(screen.getByRole('dialog')).getAllByRole('textbox')[0] as HTMLElement;
const rowName = () => within(screen.getByRole('dialog')).getAllByRole('textbox')[1] as HTMLElement;
const closeName = /close|cerrar/i;

describe('QrCodeTagManagerDialog with unsaved text', () => {
    beforeEach(() => {
        vi.mocked(fetchApi).mockReset();
        vi.mocked(fetchApi).mockImplementation(
            async () =>
                ({
                    data: { data: { items: [TAG], pagination: { total: 1, totalPages: 1 } } }
                }) as Awaited<ReturnType<typeof fetchApi>>
        );
    });

    it('asks before discarding the name of a new tag and opens empty afterwards', async () => {
        const { user, open } = await openManager();
        await user.type(newName(), 'Ferias');
        await expectDraftIsGuarded({
            user,
            field: newName,
            value: 'Ferias',
            cancelName: closeName
        });
        expect(writes()).toHaveLength(0);
        await open();
        expect(newName()).toHaveValue('');
    });

    it('asks on Escape while a tag is being renamed, without saving the draft', async () => {
        const { user } = await openManager();
        await user.type(rowName(), ' 2027');
        await user.keyboard('{Escape}');
        await user.click(await screen.findByRole('button', { name: 'Seguir editando' }));
        expect(rowName()).toHaveValue('Folletos 2027');
        expect(writes()).toHaveLength(0);

        rowName().focus();
        await user.keyboard('{Escape}');
        await user.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(writes()).toHaveLength(0);
    });

    it('still saves a rename when the field loses the focus, and then closes without asking', async () => {
        const { user } = await openManager();
        await user.type(rowName(), ' 2027');
        await user.click(screen.getByRole('button', { name: closeName }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(writes()).toHaveLength(1);
        expect(writes()[0]?.[0]).toMatchObject({ body: { name: 'Folletos 2027' } });
    });

    it('closes untouched without asking', async () => {
        const { user } = await openManager();
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
});
