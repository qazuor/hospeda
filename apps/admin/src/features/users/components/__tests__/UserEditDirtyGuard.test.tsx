import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Location = { readonly pathname: string };
type ShouldBlockFn = (args: { readonly current: Location; readonly next: Location }) => boolean;
const blocker = vi.hoisted(() => ({ shouldBlockFn: null as null | (() => boolean) }));

vi.mock('@tanstack/react-router', () => ({
    useBlocker: (opts: { shouldBlockFn: ShouldBlockFn }) => {
        // The router always passes both locations; this is a move to another screen.
        blocker.shouldBlockFn = () =>
            opts.shouldBlockFn({
                current: { pathname: '/u/1/edit' },
                next: { pathname: '/u/1' }
            });
        return { proceed: vi.fn(), reset: vi.fn(), status: 'idle' };
    }
}));

vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));

import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { UserEditDirtyGuard } from '../UserEditDirtyGuard';

const section: SectionConfig = {
    id: 'basic',
    title: 'Basic',
    layout: LayoutTypeEnum.GRID,
    fields: [{ id: 'name', type: FieldTypeEnum.TEXT, label: 'Name' }]
};

const config: EntityConfig = {
    id: 'user',
    entityType: 'user',
    sections: [section],
    viewSections: [],
    editSections: [section],
    routes: { base: '/u', view: '/u/$id', edit: '/u/$id/edit', sections: {}, editSections: {} },
    permissions: { view: [], edit: [], create: [], delete: [] }
};

function Controls() {
    const { setFieldValue, save, hasUnsavedChanges } = useEntityFormContext();
    return (
        <>
            <button
                type="button"
                onClick={() => setFieldValue('name', 'New')}
            >
                edit
            </button>
            <button
                type="button"
                onClick={() => void save()}
            >
                save
            </button>
            <output data-testid="dirty">{String(hasUnsavedChanges())}</output>
        </>
    );
}

describe('UserEditDirtyGuard (HOS-3028)', () => {
    beforeEach(() => {
        blocker.shouldBlockFn = null;
    });

    it('does not block the navigation that onSave performs after a successful save', async () => {
        // Arrange: onSave mimics EntityPageBase, which navigates to the view page
        // from inside onSave, i.e. before the provider clears its dirty state.
        let blockedDuringSave: boolean | null = null;
        const onSave = vi.fn(async () => {
            blockedDuringSave = blocker.shouldBlockFn?.() ?? null;
        });
        render(
            <EntityFormProvider
                config={config}
                initialValues={{ name: 'Old' }}
                userPermissions={[]}
                onSave={onSave}
            >
                <Controls />
                <UserEditDirtyGuard />
            </EntityFormProvider>
        );
        fireEvent.click(screen.getByText('edit'));
        expect(blocker.shouldBlockFn?.()).toBe(true);

        // Act
        await act(async () => {
            fireEvent.click(screen.getByText('save'));
        });

        // Assert
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        expect(blockedDuringSave).toBe(false);
    });

    it('is clean after a successful save', async () => {
        // Arrange
        render(
            <EntityFormProvider
                config={config}
                initialValues={{ name: 'Old' }}
                userPermissions={[]}
                onSave={vi.fn(async () => undefined)}
            >
                <Controls />
                <UserEditDirtyGuard />
            </EntityFormProvider>
        );
        fireEvent.click(screen.getByText('edit'));

        // Act
        await act(async () => {
            fireEvent.click(screen.getByText('save'));
        });

        // Assert
        await waitFor(() => expect(screen.getByTestId('dirty').textContent).toBe('false'));
        expect(blocker.shouldBlockFn?.()).toBe(false);
    });
});
