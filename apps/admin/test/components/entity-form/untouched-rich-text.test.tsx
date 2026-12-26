/**
 * HOS-4464: saving a venue or an experience must not send a `richDescription`
 * nobody touched, and must still send one that was emptied. Drives the real page,
 * form and TipTap editor with the fields of the real listing section.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { ENTITY_EDIT_FORM_ID } from '@/components/entity-header/EntityPageHeader';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { createListingIdentitySection } from '@/features/listing/config/listingIdentitySection';

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const mutateAsync = vi.fn();
const SUMMARY = 'Un resumen que alcanza el mínimo de letras';

/** The real section, with the two fields this case is about. */
function sectionFor(vertical: 'venue' | 'experience') {
    const section = createListingIdentitySection(vertical, (key) => key);
    const fields = section.fields.filter(({ id }) => id === 'summary' || id === 'richDescription');
    return filterSectionsByMode([{ ...section, fields }], 'edit');
}

async function openEdit(vertical: 'venue' | 'experience', richDescription?: string | null) {
    const editSections = sectionFor(vertical);
    const userPermissions = editSections
        .flatMap(({ fields }) => fields)
        .flatMap(({ permissions }) => [...(permissions?.view ?? []), ...(permissions?.edit ?? [])]);
    render(
        <EntityPageBase
            entityType={vertical}
            entityId="v1"
            initialMode="edit"
            entityData={{
                mode: 'edit',
                setMode: vi.fn(),
                switchToView: vi.fn(),
                switchToEdit: vi.fn(),
                entity: { id: 'v1', name: 'Bar', summary: SUMMARY, richDescription },
                isLoading: false,
                error: null,
                entityConfig: { viewSections: [], editSections },
                userPermissions,
                canView: true,
                canEdit: true,
                goToList: vi.fn(),
                goToView: vi.fn(),
                goToEdit: vi.fn(),
                updateMutation: { mutateAsync, isLoading: false }
            }}
        >
            <EntityEditContent entityType={vertical} />
        </EntityPageBase>
    );
    // The editor mounts after the first render; let its effects settle.
    await waitFor(() => expect(document.getElementById('field-richDescription')).not.toBeNull());
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const element = document.getElementById('field-richDescription') as unknown as {
        editor: Editor;
    };
    return element.editor;
}

async function changeSummaryAndSave() {
    fireEvent.change(screen.getByDisplayValue(SUMMARY), { target: { value: `${SUMMARY} nuevo` } });
    await save();
}

async function save() {
    await act(async () => {
        fireEvent.submit(document.getElementById(ENTITY_EDIT_FORM_ID) as HTMLFormElement);
    });
}

const sent = () => mutateAsync.mock.calls.map(([values]) => values);

describe.each(['venue', 'experience'] as const)('%s', (vertical) => {
    beforeEach(() => {
        mutateAsync.mockReset().mockResolvedValue({});
    });

    it.each([
        ['no value', undefined],
        ['null', null],
        // Not how the editor would write it: mounting must not rewrite it either.
        ['a text the editor would format differently', '* uno\n* dos']
    ])('does not send an untouched richDescription (%s)', async (_name, stored) => {
        await openEdit(vertical, stored);
        await changeSummaryAndSave();

        expect(sent()).toStrictEqual([{ summary: `${SUMMARY} nuevo` }]);
    });

    it('does not send one written and erased on a listing that had none', async () => {
        const editor = await openEdit(vertical, null);
        act(() => void editor.commands.setContent('algo', { emitUpdate: true }));
        act(() => void editor.commands.clearContent(true));
        await changeSummaryAndSave();

        expect(sent()).toStrictEqual([{ summary: `${SUMMARY} nuevo` }]);
    });

    it('sends the one that had content and was emptied', async () => {
        const editor = await openEdit(vertical, 'Tenía texto');
        act(() => void editor.commands.clearContent(true));
        await save();

        expect(sent()).toStrictEqual([{ richDescription: '' }]);
    });

    it('sends the one that was edited', async () => {
        const editor = await openEdit(vertical, null);
        act(() => void editor.commands.setContent('Texto nuevo', { emitUpdate: true }));
        await save();

        expect(sent()).toStrictEqual([{ richDescription: 'Texto nuevo' }]);
    });
});
