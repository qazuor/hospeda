/**
 * Test suite for the two optional SignInForm props added for the admin login
 * (HOS-2766 T-062): `forgotPasswordHref` and `resolveErrorMessage`.
 *
 * Both are backward compatible: without them the form renders and reports
 * errors exactly as before.
 *
 * @module sign-in-form.optional-props.test
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignInForm } from '../src/sign-in-form';
import type { SignInMethods } from '../src/types';

vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({
        t: (key: string) => key
    })
}));

vi.mock('../src/logger', () => ({
    authLogger: { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

const FORGOT_HREF =
    'https://hospeda.com.ar/es/auth/forgot-password/?callbackUrl=https%3A%2F%2Fadmin.hospeda.com.ar%2Fauth%2Fsignin';

const createSignIn = (emailResult: Awaited<ReturnType<SignInMethods['email']>>): SignInMethods => ({
    email: vi.fn().mockResolvedValue(emailResult),
    social: vi.fn().mockResolvedValue({})
});

const submit = async (): Promise<void> => {
    const user = userEvent.setup({ delay: null });
    await waitFor(() => {
        expect(screen.getByLabelText('auth-ui.signIn.email')).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText('auth-ui.signIn.email'), 'staff@example.com');
    await user.type(screen.getByLabelText('auth-ui.signIn.password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'auth-ui.signIn.signInButton' }));
};

describe('SignInForm optional props (HOS-2766)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('forgotPasswordHref', () => {
        it('shows the forgot-password link pointing at the given href', async () => {
            // Arrange / Act
            render(
                <SignInForm
                    signIn={createSignIn({ data: null, error: null })}
                    showOAuth={false}
                    forgotPasswordHref={FORGOT_HREF}
                />
            );

            // Assert
            const link = await screen.findByRole('link', {
                name: 'auth-ui.signIn.forgotPassword'
            });
            expect(link).toHaveAttribute('href', FORGOT_HREF);
        });

        it('renders no forgot-password link without the prop (backward compatible)', async () => {
            // Arrange / Act
            render(<SignInForm signIn={createSignIn({ data: null, error: null })} />);

            // Assert
            await waitFor(() => {
                expect(screen.getByLabelText('auth-ui.signIn.email')).toBeInTheDocument();
            });
            expect(screen.queryByText('auth-ui.signIn.forgotPassword')).not.toBeInTheDocument();
        });
    });

    describe('resolveErrorMessage', () => {
        it('replaces the raw message with the resolver output, passing status and code', async () => {
            // Arrange
            const resolver = vi.fn(() => 'Email o contraseña incorrectos');
            const error = {
                status: 401,
                code: 'INVALID_EMAIL_OR_PASSWORD',
                message: 'Invalid email or password'
            };
            render(
                <SignInForm
                    signIn={createSignIn({ data: null, error })}
                    resolveErrorMessage={resolver}
                />
            );

            // Act
            await submit();

            // Assert
            await waitFor(() => {
                expect(screen.getByRole('alert')).toHaveTextContent(
                    'Email o contraseña incorrectos'
                );
            });
            expect(screen.getByRole('alert')).not.toHaveTextContent('Invalid email or password');
            expect(resolver).toHaveBeenCalledWith(expect.objectContaining(error));
        });

        it('also resolves a thrown error (no raw exception text reaches the user)', async () => {
            // Arrange
            const resolver = vi.fn(() => 'Algo salió mal');
            const signIn: SignInMethods = {
                email: vi.fn().mockRejectedValue(new Error('Failed to fetch')),
                social: vi.fn()
            };
            render(
                <SignInForm
                    signIn={signIn}
                    resolveErrorMessage={resolver}
                />
            );

            // Act
            await submit();

            // Assert
            await waitFor(() => {
                expect(screen.getByRole('alert')).toHaveTextContent('Algo salió mal');
            });
            expect(resolver).toHaveBeenCalledWith({ message: 'Failed to fetch' });
        });

        it('keeps showing the raw message without a resolver (backward compatible)', async () => {
            // Arrange
            render(
                <SignInForm
                    signIn={createSignIn({ data: null, error: { message: 'Invalid credentials' } })}
                />
            );

            // Act
            await submit();

            // Assert
            await waitFor(() => {
                expect(screen.getByRole('alert')).toHaveTextContent('Invalid credentials');
            });
        });
    });
});
