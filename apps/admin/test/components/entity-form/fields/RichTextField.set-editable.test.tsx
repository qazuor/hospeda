/**
 * HOS-3890: disabling the form while it saves made the editor report a change
 * nobody typed, and that change cleared the error the save had just put on the
 * field. Uses the real TipTap editor on purpose: the phantom change came from it.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { RichTextField } from '@/components/entity-form/fields/RichTextField';
import { EntityCreatePageBase } from '@/components/entity-pages/EntityCreatePageBase';

const guard = vi.hoisted(() => ({ isDirty: undefined as undefined | (() => boolean) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        guard.isDirty = isDirty;
        return null;
    }
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => [] }));
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

const config = { id: 'description', label: 'Contenido', type: FieldTypeEnum.RICH_TEXT };

/** Long enough for anything the editor defers to have run. */
const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
    });

const editorReady = (container: HTMLElement) =>
    waitFor(() => expect(container.querySelector('.ProseMirror')).toBeTruthy(), {
        timeout: 20_000
    });

// jsdom has no IntersectionObserver and the sticky page header builds one.
beforeAll(() => {
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
});

describe('RichTextField disabled toggle (HOS-3890)', () => {
    it('emits no change when it is disabled and enabled again', async () => {
        // Arrange
        const onChange = vi.fn();
        const field = (disabled: boolean) => (
            <RichTextField
                config={config}
                value={'Uno\n* dos'}
                onChange={onChange}
                disabled={disabled}
            />
        );
        const { container, rerender } = render(field(false));
        await editorReady(container);

        // Act
        rerender(field(true));
        await settle();
        expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false');
        rerender(field(false));
        await settle();

        // Assert
        expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
        expect(onChange).not.toHaveBeenCalled();
    }, 60_000);

    it('keeps the API error of a create on screen, in the field and in the summary', async () => {
        // Arrange
        const mutateAsync = vi.fn(async () => {
            // Long enough for the page to render the disabled editor.
            await new Promise((resolve) => setTimeout(resolve, 50));
            throw Object.assign(new Error('400'), {
                body: {
                    success: false,
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            {
                                field: 'description',
                                messageKey: 'zodError.event.description.min',
                                code: 'TOO_SMALL',
                                zodMessage: 'zodError.event.description.min',
                                userFriendlyMessage: 'Description is too short'
                            }
                        ]
                    }
                }
            });
        });
        const { container } = render(
            <EntityCreatePageBase
                config={{
                    entityType: 'event',
                    title: 'Nuevo evento',
                    description: '',
                    entityName: 'evento',
                    entityNamePlural: 'eventos',
                    basePath: '/contenido/eventos',
                    submitLabel: 'Crear',
                    savingLabel: 'Creando',
                    successToastTitle: 'ok',
                    successToastMessage: 'ok',
                    errorToastTitle: 'error',
                    errorMessage: 'error'
                }}
                createConsolidatedConfig={() => ({
                    sections: [
                        {
                            id: 'basic',
                            title: 'Básico',
                            layout: LayoutTypeEnum.GRID,
                            modes: ['create' as const],
                            fields: [config]
                        }
                    ]
                })}
                createMutation={{ mutateAsync, isPending: false }}
                onNavigate={vi.fn()}
            />
        );
        await editorReady(container);

        // Act
        await userEvent.click(screen.getByRole('button', { name: 'Crear entidad' }));
        await screen.findByTestId('form-error-summary');
        await settle();

        // Assert
        expect(mutateAsync).toHaveBeenCalledTimes(1);
        const summary = screen.getByTestId('form-error-summary');
        const message = /descripción.*caracteres/i;
        expect(within(summary).getAllByText(message).length).toBeGreaterThan(0);
        expect(
            screen.getAllByText(message).filter((node) => !summary.contains(node)).length
        ).toBeGreaterThan(0);
        expect(guard.isDirty?.()).toBe(false);
    }, 60_000);
});
