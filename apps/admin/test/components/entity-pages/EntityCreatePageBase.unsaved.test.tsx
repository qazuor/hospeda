import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityFormSectionProps } from '@/components/entity-form/EntityFormSection';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityCreatePageBase } from '@/components/entity-pages/EntityCreatePageBase';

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
            shouldBlockFn({
                current: { pathname: '/records/new' },
                next: { pathname: '/records' }
            });
        return { status: 'idle' };
    }
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => [] }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/components/entity-form', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/components/entity-form')>()),
    EntityFormSection: ({ values, onFieldChange }: EntityFormSectionProps) => (
        <input
            aria-label="Title"
            value={String(values.title ?? '')}
            onChange={(event) => onFieldChange('title', event.target.value)}
        />
    )
}));

function createConsolidatedConfig() {
    return {
        sections: [
            {
                id: 'basic',
                title: 'Basic',
                layout: LayoutTypeEnum.GRID,
                modes: ['create' as const],
                fields: [
                    {
                        id: 'title',
                        label: 'Title',
                        type: FieldTypeEnum.TEXT,
                        defaultValue: 'Default'
                    }
                ]
            }
        ]
    };
}

function renderCreate({
    mutateAsync = vi.fn().mockResolvedValue({ id: '1' })
}: {
    mutateAsync?: (values: Record<string, unknown>) => Promise<unknown>;
} = {}) {
    const navigate = vi.fn();
    render(
        <EntityCreatePageBase
            config={{
                entityType: 'record',
                title: 'New record',
                description: '',
                entityName: 'Record',
                entityNamePlural: 'Records',
                basePath: '/records',
                submitLabel: 'Create',
                savingLabel: 'Saving',
                successToastTitle: 'Created',
                successToastMessage: 'Created',
                errorToastTitle: 'Error',
                errorMessage: 'Failed'
            }}
            createConsolidatedConfig={createConsolidatedConfig}
            createMutation={{ mutateAsync, isPending: false }}
            onNavigate={(path) => {
                if (!blocker.check()) navigate(path);
            }}
        />
    );
    return { navigate, input: screen.getByRole('textbox', { name: 'Title' }) };
}

describe('Common create navigation', () => {
    beforeEach(() => {
        blocker.check = () => false;
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                observe = vi.fn();
                disconnect = vi.fn();
            }
        );
    });

    it('allows Cancel with defaults intact, blocks a changed draft and allows reverting it', () => {
        const { navigate, input } = renderCreate();
        const cancel = screen.getByRole('button', { name: 'Cancelar creación' });
        expect(input).toHaveValue('Default');
        fireEvent.click(cancel);
        expect(navigate).toHaveBeenCalledWith('/records');
        navigate.mockClear();

        fireEvent.change(input, { target: { value: 'Draft' } });
        expect(blocker.check()).toBe(true);
        fireEvent.click(cancel);
        expect(navigate).not.toHaveBeenCalled();
        fireEvent.change(input, { target: { value: 'Default' } });
        expect(blocker.check()).toBe(false);
    });

    it('allows a successful create to redirect without blocking', async () => {
        const { navigate, input } = renderCreate({
            mutateAsync: vi.fn().mockResolvedValue({ id: '1' })
        });
        fireEvent.change(input, { target: { value: 'Draft' } });
        fireEvent.click(screen.getByRole('button', { name: 'Crear entidad' }));
        await waitFor(() => expect(navigate).toHaveBeenCalledWith('/records/1'));
        expect(blocker.check()).toBe(false);
    });

    it('keeps the draft and resumes blocking after a failed create', async () => {
        const mutateAsync = vi.fn().mockRejectedValue(new Error('Failed'));
        const { navigate, input } = renderCreate({ mutateAsync });
        fireEvent.change(input, { target: { value: 'Draft' } });
        const save = screen.getByRole('button', { name: 'Crear entidad' });
        fireEvent.click(save);
        await waitFor(() => expect(save).toBeEnabled());
        expect(mutateAsync).toHaveBeenCalledWith({ title: 'Draft' });
        expect(input).toHaveValue('Draft');
        expect(blocker.check()).toBe(true);
        expect(navigate).not.toHaveBeenCalled();
    });
});
