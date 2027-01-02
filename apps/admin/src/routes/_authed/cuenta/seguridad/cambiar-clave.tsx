/**
 * Change Password Page Route (within admin layout)
 *
 * Voluntary password change from user settings.
 * Uses the same validation rules as the forced change page.
 *
 * Features:
 * - Password strength validation (8+ chars, upper, lower, number, special)
 * - Real-time strength indicator
 * - Specific API error messages
 */

import type { TranslationKey } from '@repo/i18n';
import { AlertTriangleIcon, CheckCircleIcon, ShieldIcon, XCircleIcon } from '@repo/icons';
import { createFileRoute, useNavigate, useRouteContext } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { MainPageLayout } from '@/components/layout/MainPageLayout';
import { env } from '@/env';
import {
    PasswordRequirements,
    PasswordStrengthIndicator
} from '@/features/user-profile/components/password-strength-components';
import {
    checkPasswordRules,
    mapApiErrorToTranslationKey
} from '@/features/user-profile/components/password-validation';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { adminFetch } from '@/lib/api/admin-fetch';
import { ApiError, describeError } from '@/lib/errors';

export const Route = createFileRoute('/_authed/cuenta/seguridad/cambiar-clave')({
    component: ChangePasswordPage
});

function ChangePasswordPage() {
    const { t } = useTranslations();
    const navigate = useNavigate();
    const authState = useRouteContext({ from: '/_authed' });
    const isForced = authState?.passwordChangeRequired ?? false;

    const { addToast } = useToast();

    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

    const passwordRules = useMemo(
        () => checkPasswordRules({ password: newPassword }),
        [newPassword]
    );

    const allRulesPassed = useMemo(() => passwordRules.every((r) => r.passed), [passwordRules]);

    const validate = useCallback((): boolean => {
        const newErrors: Record<string, string> = {};

        if (!currentPassword) {
            newErrors.currentPassword = t(
                'admin-pages.me.changePassword.error.wrongCurrent' as TranslationKey
            );
        }

        if (!allRulesPassed) {
            const firstFailing = passwordRules.find((r) => !r.passed);
            if (firstFailing) {
                newErrors.newPassword = t(firstFailing.labelKey);
            }
        }

        if (newPassword !== confirmPassword) {
            newErrors.confirmPassword = t(
                'admin-pages.me.changePassword.error.mismatch' as TranslationKey
            );
        }

        setFieldErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    }, [currentPassword, newPassword, confirmPassword, allRulesPassed, passwordRules, t]);

    const handleSubmit = useCallback(
        async (e: React.FormEvent) => {
            e.preventDefault();
            setFormError(null);

            if (!validate()) return;

            setIsSubmitting(true);
            try {
                const apiUrl = env.VITE_API_URL;

                const response = await adminFetch({
                    url: `${apiUrl}/api/v1/protected/auth/change-password`,
                    init: {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ currentPassword, newPassword })
                    }
                });

                if (!response.ok) {
                    const data = await response.json().catch(() => null);
                    const apiMessage = data?.error?.message || data?.message || data?.error || '';

                    const mapped = mapApiErrorToTranslationKey({
                        message: typeof apiMessage === 'string' ? apiMessage : ''
                    });

                    if (mapped) {
                        if (mapped.field) {
                            setFieldErrors((prev) => ({
                                ...prev,
                                [mapped.field as string]: t(mapped.key)
                            }));
                        } else {
                            setFormError(t(mapped.key));
                        }
                    } else {
                        setFormError(
                            describeError({
                                error: new ApiError(String(apiMessage), {
                                    status: response.status
                                }),
                                t,
                                fallback: t(
                                    'admin-pages.me.changePassword.error.generic' as TranslationKey
                                )
                            })
                        );
                    }
                    return;
                }

                addToast({
                    message: t('admin-pages.me.changePassword.success' as TranslationKey),
                    variant: 'success'
                });
                navigate({ to: '/' });
            } catch {
                setFormError(t('admin-pages.me.changePassword.error.generic' as TranslationKey));
            } finally {
                setIsSubmitting(false);
            }
        },
        [currentPassword, newPassword, validate, addToast, navigate, t]
    );

    return (
        <MainPageLayout title={t('admin-pages.me.changePassword.title' as TranslationKey)}>
            <div className="mx-auto max-w-lg space-y-6">
                {isForced && (
                    <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4">
                        <AlertTriangleIcon className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" />
                        <div>
                            <p className="font-semibold text-foreground text-sm">
                                {t('admin-pages.me.changePassword.forced.title' as TranslationKey)}
                            </p>
                            <p className="mt-1 text-muted-foreground text-xs">
                                {t(
                                    'admin-pages.me.changePassword.forced.description' as TranslationKey
                                )}
                            </p>
                        </div>
                    </div>
                )}

                <div className="rounded-lg border bg-card p-6 shadow-sm">
                    <div className="mb-6 flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                            <ShieldIcon className="h-5 w-5 text-primary" />
                        </div>
                        <div>
                            <h2 className="font-semibold text-lg">
                                {t('admin-pages.me.changePassword.title' as TranslationKey)}
                            </h2>
                            <p className="text-muted-foreground text-sm">
                                {isForced
                                    ? t(
                                          'admin-pages.me.changePassword.forced.description' as TranslationKey
                                      )
                                    : t('admin-pages.me.changePassword.title' as TranslationKey)}
                            </p>
                        </div>
                    </div>

                    <form
                        onSubmit={handleSubmit}
                        className="space-y-4"
                    >
                        {formError && (
                            <div className="rounded-md bg-destructive/5 p-3 text-destructive text-sm">
                                {formError}
                            </div>
                        )}

                        {/* Current Password */}
                        <div className="space-y-2">
                            <label
                                htmlFor="currentPassword"
                                className="block font-medium text-sm"
                            >
                                {t(
                                    'admin-pages.me.changePassword.currentPassword' as TranslationKey
                                )}
                            </label>
                            <input
                                id="currentPassword"
                                type="password"
                                value={currentPassword}
                                onChange={(e) => {
                                    setCurrentPassword(e.target.value);
                                    setFieldErrors((prev) => {
                                        const { currentPassword: _, ...next } = prev;
                                        return next;
                                    });
                                }}
                                disabled={isSubmitting}
                                autoComplete="current-password"
                                className={`block w-full rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1 ${
                                    fieldErrors.currentPassword
                                        ? 'border-destructive focus:border-destructive focus:ring-destructive'
                                        : 'border-border focus:border-primary focus:ring-primary'
                                }`}
                            />
                            {fieldErrors.currentPassword && (
                                <p className="text-destructive text-xs">
                                    {fieldErrors.currentPassword}
                                </p>
                            )}
                        </div>

                        {/* New Password */}
                        <div className="space-y-2">
                            <label
                                htmlFor="newPassword"
                                className="block font-medium text-sm"
                            >
                                {t('admin-pages.me.changePassword.newPassword' as TranslationKey)}
                            </label>
                            <input
                                id="newPassword"
                                type="password"
                                value={newPassword}
                                onChange={(e) => {
                                    setNewPassword(e.target.value);
                                    setFieldErrors((prev) => {
                                        const { newPassword: _, ...next } = prev;
                                        return next;
                                    });
                                }}
                                disabled={isSubmitting}
                                autoComplete="new-password"
                                className={`block w-full rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1 ${
                                    fieldErrors.newPassword
                                        ? 'border-destructive focus:border-destructive focus:ring-destructive'
                                        : 'border-border focus:border-primary focus:ring-primary'
                                }`}
                            />
                            {fieldErrors.newPassword && (
                                <p className="text-destructive text-xs">
                                    {fieldErrors.newPassword}
                                </p>
                            )}

                            <div className="space-y-3">
                                {newPassword.length > 0 && (
                                    <PasswordStrengthIndicator rules={passwordRules} />
                                )}
                                <PasswordRequirements rules={passwordRules} />
                            </div>
                        </div>

                        {/* Confirm Password */}
                        <div className="space-y-2">
                            <label
                                htmlFor="confirmPassword"
                                className="block font-medium text-sm"
                            >
                                {t(
                                    'admin-pages.me.changePassword.confirmPassword' as TranslationKey
                                )}
                            </label>
                            <input
                                id="confirmPassword"
                                type="password"
                                value={confirmPassword}
                                onChange={(e) => {
                                    setConfirmPassword(e.target.value);
                                    setFieldErrors((prev) => {
                                        const { confirmPassword: _, ...next } = prev;
                                        return next;
                                    });
                                }}
                                disabled={isSubmitting}
                                autoComplete="new-password"
                                className={`block w-full rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1 ${
                                    fieldErrors.confirmPassword
                                        ? 'border-destructive focus:border-destructive focus:ring-destructive'
                                        : 'border-border focus:border-primary focus:ring-primary'
                                }`}
                            />
                            {fieldErrors.confirmPassword && (
                                <p className="text-destructive text-xs">
                                    {fieldErrors.confirmPassword}
                                </p>
                            )}
                            {confirmPassword.length > 0 &&
                                newPassword.length > 0 &&
                                !fieldErrors.confirmPassword && (
                                    <p
                                        className={`flex items-center gap-1 text-xs ${
                                            newPassword === confirmPassword
                                                ? 'text-emerald-600 dark:text-emerald-400'
                                                : 'text-destructive'
                                        }`}
                                    >
                                        {newPassword === confirmPassword ? (
                                            <>
                                                <CheckCircleIcon className="h-3.5 w-3.5" />
                                                {t(
                                                    'admin-pages.me.changePassword.confirmPassword' as TranslationKey
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                <XCircleIcon className="h-3.5 w-3.5" />
                                                {t(
                                                    'admin-pages.me.changePassword.error.mismatch' as TranslationKey
                                                )}
                                            </>
                                        )}
                                    </p>
                                )}
                        </div>

                        <button
                            type="submit"
                            disabled={isSubmitting || !allRulesPassed}
                            className="w-full rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {isSubmitting
                                ? '...'
                                : t('admin-pages.me.changePassword.submit' as TranslationKey)}
                        </button>
                    </form>
                </div>
            </div>
        </MainPageLayout>
    );
}
