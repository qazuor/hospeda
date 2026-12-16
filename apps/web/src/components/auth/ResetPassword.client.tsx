/**
 * @file ResetPassword.client.tsx
 * @description Reset-password form React island for web.
 *
 * Standalone component — no dependency on @repo/auth-ui.
 * Validates password requirements and match before calling resetPassword().
 * Shows a success state with a sign-in link after the password is updated.
 */

import { StrongPasswordSchema } from '@repo/schemas';
import { useState } from 'react';
import { GradientButton } from '@/components/ui/GradientButtonReact';
import { PasswordField, type PasswordFieldI18n } from '@/components/ui/PasswordField.client';
import { translateApiError } from '@/lib/api-errors';
import { resetPassword, useSession } from '@/lib/auth-client';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { signOutAndClearClientState } from '@/lib/sign-out';
import styles from './ResetPassword.module.css';

/** Props for the ResetPassword component. */
export interface ResetPasswordProps {
    /** Active locale — used for translations. */
    readonly locale: SupportedLocale;
    /** One-time reset token extracted from the password-reset URL query string. */
    readonly token: string;
    /** URL to the sign-in page — shown as a link in the success state. */
    readonly signInUrl: string;
    /**
     * True when `signInUrl` is the admin login (HOS-3118). The admin has its own
     * session, so the success state never asks to close the web session.
     */
    readonly signInIsAdmin?: boolean;
}

/**
 * Reset-password form that validates the new password and calls the API.
 *
 * Client-side validation:
 * - Password must be at least 8 characters.
 * - Passwords must match.
 * - Token must be present.
 *
 * @example
 * ```astro
 * <ResetPassword client:load locale={locale} token={token} signInUrl="/es/auth/signin/" />
 * ```
 */
export function ResetPassword({
    locale,
    token,
    signInUrl,
    signInIsAdmin = false
}: ResetPasswordProps) {
    const { t } = createTranslations(locale);

    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isComplete, setIsComplete] = useState(false);
    const [isSigningOut, setIsSigningOut] = useState(false);

    // BETA-216: the reset link can be opened in a browser that already holds a
    // DIFFERENT account's session. The session is read client-side only so the
    // page itself stays session-blind (and cacheable).
    const { data: session } = useSession();
    const sessionEmail = session?.user?.email;

    /** Ends the open session, then goes to the sign-in page for the new password. */
    async function handleSignOutAndContinue(): Promise<void> {
        setIsSigningOut(true);
        const { ok } = await signOutAndClearClientState();
        if (ok) {
            window.location.href = signInUrl;
            return;
        }
        setIsSigningOut(false);
        setError(
            t('auth.resetPassword.signOutError', 'No se pudo cerrar la sesión. Probá de nuevo.')
        );
    }

    /**
     * i18n strings for the shared `PasswordField`. The rule checklist matters
     * here: this form rejects weak passwords via `StrongPasswordSchema`, so
     * without it the user gets a "password too weak" error with no way to see
     * which rule they missed.
     */
    const passwordI18n: PasswordFieldI18n = {
        showPassword: t('auth.resetPassword.showPassword', 'Mostrar contraseña'),
        hidePassword: t('auth.resetPassword.hidePassword', 'Ocultar contraseña'),
        strength: {
            weak: t('auth.resetPassword.strength.weak', 'Débil'),
            medium: t('auth.resetPassword.strength.medium', 'Media'),
            strong: t('auth.resetPassword.strength.strong', 'Fuerte')
        },
        rules: {
            length: t('auth.resetPassword.rules.length', 'Al menos 8 caracteres'),
            upper: t('auth.resetPassword.rules.upper', 'Una letra mayúscula (A-Z)'),
            lower: t('auth.resetPassword.rules.lower', 'Una letra minúscula (a-z)'),
            digit: t('auth.resetPassword.rules.digit', 'Un número (0-9)'),
            special: t(
                'auth.resetPassword.rules.special',
                'Un carácter especial (por ejemplo ! @ # $ - _)'
            )
        }
    };

    /** Confirm field reuses the visibility toggle but skips the rules block. */
    const confirmI18n: PasswordFieldI18n = {
        showPassword: passwordI18n.showPassword,
        hidePassword: passwordI18n.hidePassword,
        strength: passwordI18n.strength
    };

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
        e.preventDefault();
        setError(null);

        if (!token) {
            setError(
                t('auth.resetPassword.tokenMissing', 'El enlace de recuperación no es válido')
            );
            return;
        }

        // HOS-190 slice 3: unified with SignUp/SetPassword — validate the new
        // password against the shared StrongPasswordSchema (min 8, max 128,
        // upper/lower/digit/special) instead of a bare length check, so
        // bounds and complexity are consistent across every password-setting
        // form in the app (this form previously enforced NO complexity rule
        // at all, unlike its siblings).
        const passwordResult = StrongPasswordSchema.safeParse(password);
        if (!passwordResult.success) {
            const issue = passwordResult.error.issues[0];
            if (issue?.code === 'too_big') {
                setError(
                    t(
                        'auth.resetPassword.errors.passwordMax',
                        'La contraseña no puede superar los 128 caracteres'
                    )
                );
            } else if (issue?.code === 'too_small') {
                setError(
                    t(
                        'auth.resetPassword.passwordTooShort',
                        'La contraseña debe tener al menos 8 caracteres'
                    )
                );
            } else {
                setError(
                    t(
                        'auth.resetPassword.errors.passwordWeak',
                        'La contraseña debe tener mayúsculas, minúsculas, un número y un carácter especial (por ejemplo ! @ # $ - _).'
                    )
                );
            }
            return;
        }

        if (password !== confirmPassword) {
            setError(t('auth.resetPassword.passwordMismatch', 'Las contraseñas no coinciden'));
            return;
        }

        setIsLoading(true);

        try {
            const result = await resetPassword({ newPassword: password, token });

            if (result.error) {
                setError(
                    translateApiError({
                        error: result.error,
                        t,
                        fallback: t(
                            'auth.resetPassword.error',
                            'No se pudo restablecer la contraseña'
                        )
                    })
                );
            } else {
                setIsComplete(true);
            }
        } catch {
            setError(t('auth.resetPassword.error', 'No se pudo restablecer la contraseña'));
        } finally {
            setIsLoading(false);
        }
    }

    if (isComplete) {
        return (
            <output
                className={styles.success}
                aria-live="polite"
            >
                <div
                    className={styles.successIcon}
                    aria-hidden="true"
                >
                    <CheckIcon />
                </div>
                <h2 className={styles.successTitle}>
                    {t('auth.resetPassword.successTitle', 'Contraseña actualizada')}
                </h2>
                <p className={styles.successMessage}>
                    {t(
                        'auth.resetPassword.successMessage',
                        'Tu contraseña fue actualizada exitosamente. Ya podés iniciar sesión.'
                    )}
                </p>
                {sessionEmail && !signInIsAdmin ? (
                    <>
                        <p className={styles.successMessage}>
                            {t(
                                'auth.resetPassword.activeSessionMessage',
                                'Iniciaste sesión como {{email}}. Para entrar con la contraseña nueva, cerrá esta sesión.',
                                { email: sessionEmail }
                            )}
                        </p>
                        <button
                            type="button"
                            className={styles.signInLink}
                            onClick={handleSignOutAndContinue}
                            disabled={isSigningOut}
                        >
                            {t('auth.resetPassword.signOutAndSignIn', 'Cerrar sesión')}
                        </button>
                        {error && (
                            <div
                                role="alert"
                                className={styles.error}
                            >
                                {error}
                            </div>
                        )}
                        {error && (
                            <a
                                href={signInUrl}
                                className={styles.backLink}
                            >
                                {t('auth.resetPassword.goToSignIn', 'Iniciar sesión')}
                            </a>
                        )}
                    </>
                ) : (
                    <a
                        href={signInUrl}
                        className={styles.signInLink}
                    >
                        {t('auth.resetPassword.goToSignIn', 'Iniciar sesión')}
                    </a>
                )}
            </output>
        );
    }

    return (
        <form
            className={styles.form}
            onSubmit={handleSubmit}
            noValidate
            aria-label={t('auth.resetPassword.submit', 'Restablecer contraseña')}
        >
            <div className={styles.header}>
                <h2 className={styles.title}>
                    {t('auth.resetPassword.title', 'Nueva contraseña')}
                </h2>
                <p className={styles.description}>
                    {t('auth.resetPassword.description', 'Ingresá y confirmá tu nueva contraseña.')}
                </p>
            </div>

            {error && (
                <div
                    role="alert"
                    className={styles.error}
                >
                    {error}
                </div>
            )}

            <PasswordField
                id="reset-password"
                name="password"
                label={t('auth.resetPassword.password', 'Nueva contraseña')}
                value={password}
                onChange={setPassword}
                placeholder={t('auth.resetPassword.passwordPlaceholder', 'Mínimo 8 caracteres')}
                autoComplete="new-password"
                required
                disabled={isLoading}
                showStrength
                showRuleChecklist
                i18n={passwordI18n}
            />

            <PasswordField
                id="reset-confirm-password"
                name="confirmPassword"
                label={t('auth.resetPassword.confirmPassword', 'Confirmar contraseña')}
                value={confirmPassword}
                onChange={setConfirmPassword}
                placeholder={t(
                    'auth.resetPassword.confirmPasswordPlaceholder',
                    'Repetí tu contraseña'
                )}
                autoComplete="new-password"
                required
                disabled={isLoading}
                i18n={confirmI18n}
            />

            <GradientButton
                as="button"
                type="submit"
                variant="accent"
                flat
                size="md"
                shape="rounded"
                label={
                    isLoading
                        ? t('auth.resetPassword.loading', 'Actualizando...')
                        : t('auth.resetPassword.submit', 'Restablecer contraseña')
                }
                disabled={isLoading}
                aria={{ busy: isLoading }}
                className={styles.submitButton}
            />

            <div className={styles.footer}>
                <a
                    href={signInUrl}
                    className={styles.backLink}
                >
                    {t('auth.resetPassword.backToSignIn', 'Volver al inicio de sesión')}
                </a>
            </div>
        </form>
    );
}

function CheckIcon() {
    return (
        <svg
            width="48"
            height="48"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            <circle
                cx="12"
                cy="12"
                r="10"
            />
            <path d="m9 12 2 2 4-4" />
        </svg>
    );
}
