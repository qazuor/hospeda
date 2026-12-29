/**
 * @file TestSendDialog.test.tsx
 * Tests for the campaign test-send recipient dialog (HOS-2585).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
    resolveTestSendRecipient,
    TestSendDialog
} from '@/routes/_authed/comunicacion/newsletter/campanas/-components/TestSendDialog';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, locale: 'es' })
}));

const ACTOR = 'admin@hospeda.com.ar';

function renderDialog(onSubmit = vi.fn()) {
    render(
        <TestSendDialog
            open
            onOpenChange={vi.fn()}
            defaultEmail={ACTOR}
            isPending={false}
            onSubmit={onSubmit}
        />
    );
    return {
        onSubmit,
        input: screen.getByLabelText('admin-newsletter.campaigns.testSendEmailLabel')
    };
}

describe('TestSendDialog', () => {
    it('prefills the logged-in user email', () => {
        const { input } = renderDialog();
        expect((input as HTMLInputElement).value).toBe(ACTOR);
    });

    it('submits a different valid address', async () => {
        const { onSubmit, input } = renderDialog();
        fireEvent.change(input, { target: { value: ' other@example.com ' } });
        fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ email: 'other@example.com' }));
    });

    it('submits the default address when unchanged', async () => {
        const { onSubmit } = renderDialog();
        fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ email: ACTOR }));
    });

    it('rejects an invalid address before calling onSubmit', async () => {
        const { onSubmit, input } = renderDialog();
        fireEvent.change(input, { target: { value: 'not-an-email' } });
        fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));
        expect(
            await screen.findByText('admin-newsletter.campaigns.testSendEmailInvalid')
        ).toBeInTheDocument();
        expect(onSubmit).not.toHaveBeenCalled();
    });
});

describe('TestSendDialog dismissal (AC-F1-7.6)', () => {
    function Host({ isPending = false }: { readonly isPending?: boolean }) {
        const [open, setOpen] = useState(true);
        return (
            <TestSendDialog
                open={open}
                onOpenChange={setOpen}
                defaultEmail={ACTOR}
                isPending={isPending}
                onSubmit={() => setOpen(false)}
            />
        );
    }
    const field = () => screen.getByLabelText('admin-newsletter.campaigns.testSendEmailLabel');
    const write = () => fireEvent.change(field(), { target: { value: 'other@example.com' } });
    const cancel = () =>
        fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendCancel'));
    const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });
    const dismissals = [
        ['Cancel', cancel],
        ['Escape', pressEscape]
    ] as const;

    it.each(dismissals)('asks on %s and keeps the typed address', (_name, dismiss) => {
        render(<Host />);
        write();

        dismiss();
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        fireEvent.click(screen.getByText('admin-common.unsavedChanges.stay'));

        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(field()).toHaveValue('other@example.com');
    });

    it('closes once the discard is confirmed', () => {
        render(<Host />);
        write();

        cancel();
        fireEvent.click(screen.getByText('admin-common.unsavedChanges.leave'));

        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each(dismissals)('closes on %s without asking when nothing changed', (_name, dismiss) => {
        render(<Host />);

        dismiss();

        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('closes after sending without asking', async () => {
        render(<Host />);
        write();

        fireEvent.click(screen.getByText('admin-newsletter.campaigns.testSendSubmit'));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('neither closes nor asks while it is sending', () => {
        const { rerender } = render(<Host />);
        write();
        rerender(<Host isPending />);

        pressEscape();

        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(field()).toHaveValue('other@example.com');
    });
});

describe('resolveTestSendRecipient', () => {
    it('returns undefined when the address is the actor email (case-insensitive)', () => {
        expect(
            resolveTestSendRecipient({ email: 'ADMIN@hospeda.com.ar', actorEmail: ACTOR })
        ).toBeUndefined();
    });

    it('returns the typed address when it differs', () => {
        expect(resolveTestSendRecipient({ email: 'x@y.com', actorEmail: ACTOR })).toBe('x@y.com');
    });
});
