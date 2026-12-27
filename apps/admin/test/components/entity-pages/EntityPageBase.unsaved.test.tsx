import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';

const blocker = vi.hoisted(() => ({ check: (): boolean => false }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useBlocker: ({
        shouldBlockFn
    }: {
        shouldBlockFn: (input: {
            current: { pathname: string };
            next: { pathname: string };
        }) => boolean;
    }) => {
        blocker.check = () =>
            shouldBlockFn({ current: { pathname: '/edit' }, next: { pathname: '/view' } });
        return { status: 'idle' };
    }
}));

function Editor() {
    const form = useEntityFormContext();
    return (
        <>
            <input
                aria-label="Title"
                value={String(form.values.title)}
                onChange={(event) => form.setFieldValue('title', event.target.value)}
            />
            <button
                type="button"
                onClick={() => void form.save().catch(() => undefined)}
            >
                Save draft
            </button>
            <span>{form.isSaving ? 'Saving' : 'Idle'}</span>
        </>
    );
}

function renderEdit(mutateAsync: (values: Record<string, unknown>) => Promise<unknown>) {
    const navigate = vi.fn();
    const goToView = vi.fn(() => {
        if (!blocker.check()) navigate();
    });
    render(
        <EntityPageBase
            entityType="post"
            entityId="1"
            initialMode="edit"
            entityData={{
                mode: 'edit',
                setMode: vi.fn(),
                switchToView: vi.fn(),
                switchToEdit: vi.fn(),
                entity: { title: 'Original' },
                isLoading: false,
                error: null,
                canView: true,
                canEdit: true,
                userPermissions: [],
                goToList: vi.fn(),
                goToView,
                goToEdit: vi.fn(),
                updateMutation: { mutateAsync, isLoading: false },
                entityConfig: {
                    viewSections: [],
                    editSections: [
                        {
                            id: 'basic',
                            title: 'Basic',
                            layout: LayoutTypeEnum.GRID,
                            fields: [{ id: 'title', label: 'Title', type: FieldTypeEnum.TEXT }]
                        }
                    ]
                }
            }}
        >
            <Editor />
        </EntityPageBase>
    );
    return { navigate, goToView, input: screen.getByRole('textbox', { name: 'Title' }) };
}

describe('Shared edit navigation', () => {
    beforeEach(() => {
        blocker.check = () => false;
    });

    it('allows leaving untouched, but blocks a dirty Cancel', () => {
        const { navigate, goToView, input } = renderEdit(vi.fn());
        expect(blocker.check()).toBe(false);
        fireEvent.change(input, { target: { value: 'Draft' } });
        expect(blocker.check()).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar edición' }));
        expect(goToView).toHaveBeenCalledOnce();
        expect(navigate).not.toHaveBeenCalled();
    });

    it('marks the header as unsaved only while something differs from the stored value', () => {
        const { input } = renderEdit(vi.fn());
        expect(screen.queryByTestId('dirty-indicator')).not.toBeInTheDocument();
        fireEvent.change(input, { target: { value: 'Draft' } });
        expect(screen.getByTestId('dirty-indicator')).toBeInTheDocument();
        fireEvent.change(input, { target: { value: 'Original' } });
        expect(screen.queryByTestId('dirty-indicator')).not.toBeInTheDocument();
        expect(blocker.check()).toBe(false);
    });

    it('lets successful save navigate even before dirty state clears', async () => {
        const { navigate, input } = renderEdit(vi.fn().mockResolvedValue({}));
        fireEvent.change(input, { target: { value: 'Draft' } });
        expect(blocker.check()).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
        await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    });

    it('keeps the draft and resumes blocking after a failed save', async () => {
        const mutateAsync = vi.fn().mockRejectedValue(new Error('Save failed'));
        const { navigate, input } = renderEdit(mutateAsync);
        fireEvent.change(input, { target: { value: 'Draft' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ title: 'Draft' }));
        await screen.findByText('Idle');
        expect(input).toHaveValue('Draft');
        expect(blocker.check()).toBe(true);
        expect(navigate).not.toHaveBeenCalled();
    });
});
