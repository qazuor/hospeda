/**
 * Tests for `InternalAccountCard` (HOS-3026).
 *
 * What would make the control silently wrong:
 *  - an admin without `MANAGE_USERS` (even holding `USER_UPDATE_ANY`) sees it;
 *  - the switch does not show the stored flag;
 *  - flipping it sends anything before the admin confirms, or cancelling sends it;
 *  - the confirmation does not state the consequence of that direction;
 *  - flipping it sends the wrong state, or the success copy is the opposite one;
 *  - a failed change reads as a success.
 */

import { PermissionEnum } from '@repo/schemas';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import es from '../../../../../../../packages/i18n/src/locales/es/common.json';
import { InternalAccountCard } from '../InternalAccountCard';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        // The refusal reasons are the real Spanish ones; the rest of the copy stays as its key.
        t: (key: string) => {
            const reasons: Readonly<Record<string, string>> = es.apiError;
            return reasons[key.replace('common.apiError.', '')] ?? key;
        },
        locale: 'es'
    })
}));

const permissions = vi.fn<() => PermissionEnum[]>(() => []);
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => permissions()
}));

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ isLoading: false })
}));

const addToast = vi.fn();
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast })
}));

type MutateOptions = {
    readonly onSuccess?: () => void;
    readonly onError?: (error: unknown) => void;
};
const mutate = vi.fn<(body: { internal: boolean }, options?: MutateOptions) => void>();
const mutationInputs = vi.fn();
const mutationState = { isPending: false };
vi.mock('../../hooks/useInternalAccount', () => ({
    useSetInternalAccountMutation: (input: unknown) => {
        mutationInputs(input);
        return { mutate, isPending: mutationState.isPending };
    }
}));

const USER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

describe('InternalAccountCard', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mutationState.isPending = false;
        permissions.mockReturnValue([PermissionEnum.MANAGE_USERS]);
    });

    it('renders nothing without MANAGE_USERS, even with USER_UPDATE_ANY', () => {
        // Arrange
        permissions.mockReturnValue([PermissionEnum.USER_UPDATE_ANY, PermissionEnum.USER_READ_ALL]);

        // Act
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={false}
            />
        );

        // Assert
        expect(screen.queryByTestId('internal-account-card')).toBeNull();
        expect(screen.queryByRole('switch')).toBeNull();
    });

    it.each([true, false])('shows the stored flag (%s)', (stored) => {
        // Act
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={stored}
            />
        );

        // Assert
        expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', String(stored));
        expect(mutationInputs).toHaveBeenCalledWith({ userId: USER_ID });
    });

    it('marks an unmarked account and announces it', async () => {
        // Arrange
        mutate.mockImplementation((_body, options) => options?.onSuccess?.());
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={false}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('switch'));
        await userEvent.click(screen.getByTestId('internal-account-confirm'));

        // Assert
        expect(mutate).toHaveBeenCalledWith({ internal: true }, expect.any(Object));
        expect(addToast).toHaveBeenCalledWith(
            expect.objectContaining({
                variant: 'success',
                message: 'admin-pages.access.users.internalAccount.markedSuccess'
            })
        );
    });

    it('unmarks a marked account and announces it', async () => {
        // Arrange
        mutate.mockImplementation((_body, options) => options?.onSuccess?.());
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={true}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('switch'));
        await userEvent.click(screen.getByTestId('internal-account-confirm'));

        // Assert
        expect(mutate).toHaveBeenCalledWith({ internal: false }, expect.any(Object));
        expect(addToast).toHaveBeenCalledWith(
            expect.objectContaining({
                variant: 'success',
                message: 'admin-pages.access.users.internalAccount.unmarkedSuccess'
            })
        );
    });

    it('reports a failed change as an error', async () => {
        // Arrange
        mutate.mockImplementation((_body, options) => options?.onError?.(new Error('403')));
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={false}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('switch'));
        await userEvent.click(screen.getByTestId('internal-account-confirm'));

        // Assert
        expect(addToast).toHaveBeenCalledWith(
            expect.objectContaining({
                variant: 'error',
                message: 'admin-pages.access.users.internalAccount.error'
            })
        );
        expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
    });

    it.each([
        ['TARGET_REQUIRES_USER_BLOCK_PRIVILEGED', /puede bloquear usuarios/],
        ['SUBJECT_OUTRANKS_ACTOR', /permiso reservado que vos no tenés/]
    ])('says in Spanish why a privileged account is refused: %s (HOS-4498)', async (reason, message) => {
        // Arrange
        const refusal = new ApiError('raw English text', {
            status: 403,
            body: { success: false, error: { code: 'FORBIDDEN', message: 'raw', reason } }
        });
        mutate.mockImplementation((_body, options) => options?.onError?.(refusal));
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={false}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('switch'));
        await userEvent.click(screen.getByTestId('internal-account-confirm'));

        // Assert
        expect(addToast).toHaveBeenCalledWith({
            variant: 'error',
            message: expect.stringMatching(message)
        });
    });

    it.each([
        [false, 'confirmMarkTitle', 'confirmMarkBody'],
        [true, 'confirmUnmarkTitle', 'confirmUnmarkBody']
    ])('stored=%s: toggling asks for confirmation with the consequence and sends nothing yet', async (stored, title, body) => {
        // Arrange
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={stored}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('switch'));

        // Assert
        const dialog = screen.getByTestId('internal-account-confirm-dialog');
        expect(
            within(dialog).getByText(`admin-pages.access.users.internalAccount.${title}`)
        ).toBeInTheDocument();
        expect(
            within(dialog).getByText(`admin-pages.access.users.internalAccount.${body}`)
        ).toBeInTheDocument();
        expect(mutate).not.toHaveBeenCalled();
    });

    it.each([
        true,
        false
    ])('stored=%s: cancelling the confirmation sends nothing', async (stored) => {
        // Arrange
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={stored}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('switch'));
        await userEvent.click(screen.getByTestId('internal-account-confirm-cancel'));

        // Assert
        expect(mutate).not.toHaveBeenCalled();
        expect(screen.queryByTestId('internal-account-confirm-dialog')).toBeNull();
    });

    it('disables the switch while the change is in flight', () => {
        // Arrange
        mutationState.isPending = true;

        // Act
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={false}
            />
        );

        // Assert
        expect(screen.getByRole('switch')).toBeDisabled();
    });

    it('names the account in the confirmation', async () => {
        render(
            <InternalAccountCard
                userName="Ana Pérez"
                userId={USER_ID}
                isInternalAccount={false}
            />
        );

        await userEvent.click(screen.getByRole('switch'));

        expect(screen.getByRole('alertdialog')).toHaveTextContent('Ana Pérez');
    });
});
