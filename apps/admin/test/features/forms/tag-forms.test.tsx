import es from '@repo/i18n/locales/es/admin-common.json';
import { LifecycleStatusEnum, TagColorEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminTagForm } from '@/components/tags/AdminTagForm';
import { CreateOwnTagDialog } from '@/components/tags/CreateOwnTagDialog';
import { EditOwnTagDialog } from '@/components/tags/EditOwnTagDialog';
import { PostTagForm } from '@/components/tags/PostTagForm';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/shared/UnsavedChangesGuard', async (original) => ({
    ...(await original<typeof import('@/components/shared/UnsavedChangesGuard')>()),
    UnsavedChangesGuard: () => null
}));

const defaults = {
    name: 'Original',
    slug: 'original',
    color: TagColorEnum.BLUE,
    icon: 'star',
    description: 'Detalle',
    lifecycleState: LifecycleStatusEnum.ACTIVE
};

const name = () => screen.getByRole('textbox', { name: /Nombre/ });
const type = (value: string) => fireEvent.change(name(), { target: { value } });
const validationError = () =>
    new ApiError('Invalid', {
        status: 400,
        body: {
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                details: [{ field: 'name', messageKey: 'zodError.tag.name.max', code: 'TOO_BIG' }]
            }
        }
    });

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe.each([
    { label: 'admin', Form: AdminTagForm, extra: { tagType: 'SYSTEM' as const } },
    { label: 'post', Form: PostTagForm, extra: {} }
])('$label tag form', ({ label, Form, extra }) => {
    function setup(onSubmit: () => Promise<void>) {
        render(
            <Form
                tagType="SYSTEM"
                {...extra}
                mode="edit"
                defaultValues={defaults}
                isSubmitting={false}
                onSubmit={onSubmit}
            />
        );
        return () => fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    }

    it('announces an invalid save, focuses the field and does not send', async () => {
        const save = vi.fn();
        const submit = setup(save);
        // The partial tag schema drops an empty name; the blog one refuses it.
        type(label === 'post' ? '' : 'a');
        submit();
        expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
        expect(name()).toHaveFocus();
        expect(name()).toHaveAttribute('aria-invalid', 'true');
        expect(name()).toHaveAttribute('aria-describedby');
        expect(document.body.textContent).not.toContain('{{');
        expect(save).not.toHaveBeenCalled();
    });

    it('keeps the draft and shows the screen text when the server fails', async () => {
        const submit = setup(vi.fn().mockRejectedValue(new Error('boom')));
        type('Borrador');
        submit();
        expect(await screen.findByRole('alert')).toHaveTextContent('Error al guardar los cambios.');
        expect(name()).toHaveValue('Borrador');
    });

    it('marks the field an API refusal names', async () => {
        const submit = setup(vi.fn().mockRejectedValue(validationError()));
        type('Borrador');
        submit();
        await waitFor(() => expect(name()).toHaveAttribute('aria-invalid', 'true'));
        expect(name()).toHaveValue('Borrador');
    });

    it('sends the exact body', async () => {
        const save = vi.fn().mockResolvedValue(undefined);
        const submit = setup(save);
        type('Borrador');
        submit();
        const { slug, ...shared } = { ...defaults, name: 'Borrador' };
        await waitFor(() =>
            expect(save.mock.calls).toStrictEqual([
                [label === 'post' ? { ...shared, slug } : shared]
            ])
        );
    });
});

const tag = { ...defaults, id: 't1' } as unknown as Parameters<typeof EditOwnTagDialog>[0]['tag'];

describe.each([
    {
        label: 'own tag creation',
        ui: <CreateOwnTagDialog trigger={<button type="button">abrir</button>} />,
        save: 'Crear tag',
        initial: '',
        method: 'POST'
    },
    {
        label: 'own tag edit',
        ui: (
            <EditOwnTagDialog
                tag={tag}
                trigger={<button type="button">abrir</button>}
            />
        ),
        save: 'Guardar cambios',
        initial: 'Original',
        method: 'PATCH'
    }
])('$label dialog', ({ ui, save, initial, method }) => {
    const open = () => {
        render(<QueryClientProvider client={createTestQueryClient()}>{ui}</QueryClientProvider>);
        fireEvent.click(screen.getByText('abrir'));
    };
    const submit = () => fireEvent.click(screen.getByRole('button', { name: save }));

    it('announces an invalid save without calling the API', async () => {
        open();
        type('a');
        submit();
        expect(await screen.findByText(/Revisá (el campo|los campos)/)).toBeVisible();
        expect(name()).toHaveFocus();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('keeps the dialog and the draft after a server failure', async () => {
        vi.mocked(fetchApi).mockRejectedValue(new ApiError('boom', { status: 500 }));
        open();
        type('Borrador');
        if (method === 'POST') {
            fireEvent.click(screen.getByRole('combobox', { name: /Color/ }));
            fireEvent.click(await screen.findByRole('option', { name: /Azul$/ }));
        }
        submit();
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(name()).toHaveValue('Borrador');
        expect(vi.mocked(fetchApi).mock.calls[0]?.[0]).toMatchObject({
            method,
            body: expect.objectContaining({ name: 'Borrador', color: TagColorEnum.BLUE })
        });
    });

    it('asks before discarding and reopens with the defaults', async () => {
        open();
        type('Borrador');
        fireEvent.keyDown(name(), { key: 'Escape' });
        fireEvent.click(await screen.findByText(es.unsavedChanges.stay));
        expect(name()).toHaveValue('Borrador');
        fireEvent.keyDown(name(), { key: 'Escape' });
        fireEvent.click(await screen.findByText(es.unsavedChanges.leave));
        await waitFor(() => expect(screen.queryByRole('textbox', { name: /Nombre/ })).toBeNull());
        fireEvent.click(screen.getByText('abrir'));
        expect(name()).toHaveValue(initial);
    });
});
