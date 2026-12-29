import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

/** Button names of the confirmation in Spanish, for tests that use the real copy. */
const SPANISH = { stay: 'Seguir editando', leave: 'Descartar y salir' } as const;

/** Button names of the confirmation for tests whose `t` returns the key. */
export const UNSAVED_CHANGES_KEYS = {
    stay: 'admin-common.unsavedChanges.stay',
    leave: 'admin-common.unsavedChanges.leave'
} as const;

/**
 * Asserts the unsaved-changes contract of an open dialog whose field already holds
 * `value`: Cancel and Escape ask first, staying keeps what was typed, the question
 * never shows it, and only discarding closes the dialog.
 */
export async function expectDraftIsGuarded({
    user,
    field,
    value,
    cancelName,
    names = SPANISH
}: {
    readonly user: UserEvent;
    readonly field: () => HTMLElement;
    readonly value: string | number;
    readonly cancelName: string | RegExp;
    readonly names?: { readonly stay: string; readonly leave: string };
}): Promise<void> {
    const cancel = () => user.click(screen.getByRole('button', { name: cancelName }));
    for (const dismiss of [cancel, () => user.keyboard('{Escape}')]) {
        await dismiss();
        const question = await screen.findByRole('alertdialog');
        expect(question).not.toHaveTextContent(String(value));
        await user.click(within(question).getByRole('button', { name: names.stay }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        expect(field()).toHaveValue(value);
    }
    await cancel();
    await user.click(await screen.findByRole('button', { name: names.leave }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
}
