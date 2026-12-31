import { LifecycleStatusEnum, TagColorEnum } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminTagForm } from '@/components/tags/AdminTagForm';
import { OwnTagForm } from '@/components/tags/OwnTagForm';
import { PostTagForm } from '@/components/tags/PostTagForm';
import { expectNoUnhandledRejection } from '../../helpers/unhandled-rejection';

vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.unmock('@/hooks/use-translations');
const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));

const defaults = {
    name: 'Original',
    color: TagColorEnum.BLUE,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    icon: 'star',
    description: 'Descripción'
};

it('labels the blog tag creation form in Spanish', () => {
    render(
        <PostTagForm
            mode="create"
            isSubmitting={false}
            onSubmit={vi.fn()}
        />
    );
    expect(screen.getByRole('form', { name: 'Crear etiqueta del blog' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Crear etiqueta del blog' })).toBeVisible();
});

const cases = [
    { name: 'admin', Form: AdminTagForm, extra: { tagType: 'SYSTEM' } as const, body: {} },
    { name: 'own', Form: OwnTagForm, extra: {}, body: {} },
    { name: 'post', Form: PostTagForm, extra: {}, body: { slug: 'original' } }
] as const;

describe.each(cases)('$name tag submission', ({ Form, extra, body }) => {
    function setup(onSubmit: () => Promise<void>) {
        render(
            <Form
                tagType="SYSTEM"
                {...extra}
                mode="edit"
                defaultValues={{ ...defaults, ...body }}
                isSubmitting={false}
                onSubmit={onSubmit}
            />
        );
        const input = screen.getByRole('textbox', { name: /Nombre/ });
        const button = screen.getByRole('button', { name: 'Guardar cambios' });
        fireEvent.change(input, { target: { value: 'Borrador' } });
        return { input, button };
    }

    it('submits the exact payload', async () => {
        const save = vi.fn().mockResolvedValue(undefined);
        const { button } = setup(save);
        fireEvent.click(button);
        await waitFor(() =>
            expect(save.mock.calls).toStrictEqual([[{ ...defaults, ...body, name: 'Borrador' }]])
        );
    });

    it('retains the draft and can submit again after a failure', async () => {
        const save = vi.fn().mockRejectedValueOnce(new Error('Server failed'));
        const { input, button } = setup(save);
        await expectNoUnhandledRejection(async () => {
            fireEvent.click(button);
            await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        });
        // The page already shows the failure in its banner: one notice, not two.
        expect(addToast).not.toHaveBeenCalled();
        expect(input).toHaveValue('Borrador');
        expect(button).toBeEnabled();
        fireEvent.click(button);
        await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    });
});
