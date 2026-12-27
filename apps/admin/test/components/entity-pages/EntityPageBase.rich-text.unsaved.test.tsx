/**
 * HOS-3926: opening an edit with a rich text field must not count as a change.
 * Uses the real TipTap editor on purpose: the phantom change came from it.
 */
import { act, render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';

const guard = vi.hoisted(() => ({ isDirty: undefined as undefined | (() => boolean) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        guard.isDirty = isDirty;
        return null;
    }
}));
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

it.each([
    'Hola mundo',
    'Uno\n* dos\n* tres'
])('does not flag an untouched rich text edit: %j', async (content) => {
    const { container } = render(
        <EntityPageBase
            entityType="post"
            entityId="1"
            initialMode="edit"
            entityData={{
                mode: 'edit',
                setMode: vi.fn(),
                switchToView: vi.fn(),
                switchToEdit: vi.fn(),
                entity: { content },
                isLoading: false,
                error: null,
                canView: true,
                canEdit: true,
                userPermissions: [],
                goToList: vi.fn(),
                goToView: vi.fn(),
                goToEdit: vi.fn(),
                updateMutation: { mutateAsync: vi.fn(), isLoading: false },
                entityConfig: {
                    viewSections: [],
                    editSections: [
                        {
                            id: 'basic',
                            title: 'Basic',
                            layout: LayoutTypeEnum.GRID,
                            fields: [
                                { id: 'content', label: 'Content', type: FieldTypeEnum.RICH_TEXT }
                            ]
                        }
                    ]
                }
            }}
        >
            <EntityEditContent
                entityType="post"
                flat
            />
        </EntityPageBase>
    );
    await waitFor(() => expect(container.querySelector('.ProseMirror')).toBeTruthy(), {
        timeout: 20_000
    });
    // The editor reports its changes with a delay.
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(guard.isDirty?.()).toBe(false);
}, 60_000);
