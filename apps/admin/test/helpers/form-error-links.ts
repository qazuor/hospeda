import { fireEvent, screen, within } from '@testing-library/react';
import { expect } from 'vitest';
import { ApiError } from '@/lib/errors/api-error';

/** Reject a valid draft with a server error for every editable path under test. */
export function fieldRejection(paths: readonly string[]) {
    return new ApiError('Invalid', {
        status: 400,
        body: {
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                details: paths.map((field) => ({
                    field,
                    code: 'custom',
                    messageKey: 'zodError.whatsappLinkReview.reason.min'
                }))
            }
        }
    });
}

/** Check both the inline association and navigation from the actual summary. */
export async function expectErrorLinks(paths: readonly string[]) {
    const summary = await screen.findByRole('alert');
    for (const path of paths) {
        const button = await within(summary).findByTestId(`go-to-field-${path}`);
        button.focus();
        fireEvent.click(button);
        const control = document.activeElement;
        expect(control, path).toHaveAttribute('name', path);
        const peers = Array.from(control?.closest('form')?.querySelectorAll('[name]') ?? []).filter(
            (peer) => peer.getAttribute('name') === path
        );
        for (const peer of peers) {
            expect(peer, path).toHaveAttribute('aria-invalid', 'true');
            expect(peer, path).toHaveAccessibleDescription(/\S/);
            const description = peer.getAttribute('aria-describedby');
            expect(description, path).toBeTruthy();
            expect(button.closest('li')).toHaveTextContent(
                document.getElementById(description ?? '')?.textContent ?? 'Missing inline error'
            );
        }
    }
}
