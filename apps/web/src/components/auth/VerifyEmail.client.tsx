/**
 * @file VerifyEmail.client.tsx
 * @description Email verification React island for web.
 *
 * Standalone component — no dependency on @repo/auth-ui.
 * NOT a form. Auto-verifies on mount using the token prop.
 * Redirects automatically after success (with configurable delay).
 */

import { useEffect, useMemo, useState } from 'react';
import { translateApiError } from '@/lib/api-errors';
import { clearCachedAuthMe } from '@/lib/auth-cache';
import { verifyEmail } from '@/lib/auth-client';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './VerifyEmail.module.css';

/** Possible verification states. */
type VerifyStatus = 'loading' | 'success' | 'error';

/** Props for the VerifyEmail component. */
export interface VerifyEmailProps {
    /** Active locale — used for translations. */
    readonly locale: SupportedLocale;
    /** One-time verification token from the email link query string. */
    readonly token: string;
    /** URL to redirect to after successful verification. */
    readonly redirectTo: string;
    /** Sign-in page, offered when the verification fails. */
    readonly signInHref: string;
    /** Milliseconds to wait before redirecting on success. Defaults to 3000. */
    readonly redirectDelay?: number;
}

/**
 * Email verification component that auto-verifies on mount.
 *
 * Shows three distinct UI states:
 * - loading: spinner while the API call is in flight.
 * - success: checkmark + countdown message, then redirects.
 * - error: error message with a hint to check the link.
 *
 * @example
 * ```astro
 * <VerifyEmail
 *   client:load
 *   locale={locale}
 *   token={token}
 *   redirectTo={continuePath}
 *   signInHref={signInPath}
 *   redirectDelay={3000}
 * />
 * ```
 */
export function VerifyEmail({
    locale,
    token,
    redirectTo,
    signInHref,
    redirectDelay = 3000
}: VerifyEmailProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);

    const [status, setStatus] = useState<VerifyStatus>('loading');
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    useEffect(() => {
        let redirectTimer: ReturnType<typeof setTimeout> | null = null;

        async function verify(): Promise<void> {
            if (!token) {
                setErrorMessage(
                    t('auth.verifyEmail.tokenMissing', 'El enlace de verificación no es válido')
                );
                setStatus('error');
                return;
            }

            try {
                const result = await verifyEmail({ token });

                if (result.error) {
                    setErrorMessage(
                        translateApiError({
                            error: result.error,
                            t,
                            fallback: t(
                                'auth.verifyEmail.error',
                                'La verificación falló. El enlace puede haber expirado.'
                            )
                        })
                    );
                    setStatus('error');
                } else {
                    // HOS-1206: the API signs the visitor in on verification
                    // (`autoSignInAfterVerification`), so any guest `/auth/me`
                    // snapshot in this tab is now a lie — drop it before the
                    // redirect, or a session-blind target paints them anonymous.
                    clearCachedAuthMe();
                    setStatus('success');
                    redirectTimer = setTimeout(() => {
                        window.location.replace(redirectTo);
                    }, redirectDelay);
                }
            } catch {
                setErrorMessage(
                    t(
                        'auth.verifyEmail.error',
                        'La verificación falló. El enlace puede haber expirado.'
                    )
                );
                setStatus('error');
            }
        }

        void verify();

        return () => {
            if (redirectTimer !== null) {
                clearTimeout(redirectTimer);
            }
        };
    }, [token, redirectTo, redirectDelay, t]);

    if (status === 'loading') {
        return (
            <output
                className={styles.stateContainer}
                aria-live="polite"
                aria-label={t('auth.verifyEmail.verifying', 'Verificando correo electrónico...')}
            >
                <div
                    className={styles.spinner}
                    aria-hidden="true"
                />
                <p className={styles.stateMessage}>
                    {t('auth.verifyEmail.verifying', 'Verificando correo electrónico...')}
                </p>
            </output>
        );
    }

    if (status === 'success') {
        return (
            <output
                className={styles.stateContainer}
                aria-live="polite"
            >
                <div
                    className={styles.successIcon}
                    aria-hidden="true"
                >
                    <CheckCircleIcon />
                </div>
                <h2 className={styles.successTitle}>
                    {t('auth.verifyEmail.successTitle', 'Correo verificado')}
                </h2>
                <p className={styles.stateMessage}>
                    {t(
                        'auth.verifyEmail.successMessage',
                        'Tu correo fue verificado exitosamente. Redirigiendo...'
                    )}
                </p>
            </output>
        );
    }

    return (
        <div
            className={styles.stateContainer}
            role="alert"
            aria-live="assertive"
        >
            <div
                className={styles.errorIcon}
                aria-hidden="true"
            >
                <AlertCircleIcon />
            </div>
            <h2 className={styles.errorTitle}>
                {t('auth.verifyEmail.errorTitle', 'Verificación fallida')}
            </h2>
            {errorMessage && <p className={styles.stateMessage}>{errorMessage}</p>}
            <p className={styles.hint}>
                {t(
                    'auth.verifyEmail.hint',
                    'El enlace puede haber expirado. Solicitá uno nuevo desde la página de inicio de sesión.'
                )}
            </p>
            <div className={styles.recoveryActions}>
                <a
                    href={signInHref}
                    className={styles.recoveryLink}
                >
                    {t('auth.verifyEmail.backToSignIn', 'Volver a iniciar sesión')}
                </a>
            </div>
        </div>
    );
}

function CheckCircleIcon() {
    return (
        <svg
            width="56"
            height="56"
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

function AlertCircleIcon() {
    return (
        <svg
            width="56"
            height="56"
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
            <line
                x1="12"
                x2="12"
                y1="8"
                y2="12"
            />
            <line
                x1="12"
                x2="12.01"
                y1="16"
                y2="16"
            />
        </svg>
    );
}
