import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TranslationOverrideModal } from '@/features/content/components/TranslationOverrideModal';
import { expectDraftIsGuarded, UNSAVED_CHANGES_KEYS } from '../../helpers/expect-draft-is-guarded';
import { renderWithProviders } from '../../helpers/render-with-providers';

const onSave = vi.fn();

function Harness() {
    const [open, setOpen] = useState(true);
    return (
        <TranslationOverrideModal
            open={open}
            onClose={() => setOpen(false)}
            onSave={(value) => {
                onSave(value);
                setOpen(false);
            }}
            fieldType="name"
            locale="en"
            currentValue="River cabin"
        />
    );
}

const field = () => screen.getByRole('textbox');

describe('TranslationOverrideModal with unsaved text', () => {
    it('asks before discarding an edited translation', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Harness />);
        await user.type(field(), ' by the beach');
        await expectDraftIsGuarded({
            user,
            field,
            value: 'River cabin by the beach',
            cancelName: 'admin-common.aiTranslate.overrideCancel',
            names: UNSAVED_CHANGES_KEYS
        });
        expect(onSave).not.toHaveBeenCalled();
    });

    it('closes untouched without asking', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Harness />);
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('closes after saving without asking', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Harness />);
        await user.type(field(), ' 2');
        await user.click(
            screen.getByRole('button', { name: 'admin-common.aiTranslate.overrideSave' })
        );
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(onSave).toHaveBeenCalledWith('River cabin 2');
    });
});
