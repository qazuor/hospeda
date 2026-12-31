/**
 * HOS-3458 (AC-18.6): «I did not ask for this» on an account with an agreement keeps the
 * account and says so.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountClaimReject } from '@/components/account-claim/AccountClaimReject.client';
import { apiClient } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiClient: { post: vi.fn(), postProtected: vi.fn() } }));
const post = vi.mocked(apiClient.post);

const TOKEN = 'a'.repeat(43);
/** The refusal as `rejectClaim` answers it. */
const refusal = (reason: string) => ({
    ok: false as const,
    error: {
        status: 409,
        code: 'ALREADY_EXISTS',
        reason,
        message: 'This account has an agreement with Hospeda.'
    }
});
const user = userEvent.setup({ delay: null });

const press = async () => {
    render(<AccountClaimReject locale="es" />);
    await user.click(screen.getByRole('button', { name: 'Sí, borrar la cuenta' }));
};

beforeEach(() => {
    post.mockReset();
    window.history.replaceState(null, '', `/es/cuenta/cancelar/#t=${TOKEN}`);
});

describe('AccountClaimReject with an agreement', () => {
    it('shows the agreement message and the contact link, and deletes nothing', async () => {
        post.mockResolvedValue(refusal('ACCOUNT_HAS_AGREEMENT') as never);

        await press();

        expect(
            await screen.findByText('Esta cuenta tiene un acuerdo con Hospeda. Escribinos.')
        ).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Escribirnos' })).toHaveAttribute(
            'href',
            '/es/contacto/'
        );
        expect(screen.queryByText('Borramos la cuenta')).toBeNull();
        expect(screen.queryByText(/Algo falló/)).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('any other 409 stays a failure that can be retried', async () => {
        post.mockResolvedValue(refusal('SOMETHING_ELSE') as never);

        await press();

        expect(await screen.findByRole('alert')).toHaveTextContent('Algo falló');
        expect(screen.getByRole('button', { name: 'Sí, borrar la cuenta' })).toBeEnabled();
    });
});
