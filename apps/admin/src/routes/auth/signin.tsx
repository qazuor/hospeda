/**
 * Admin login route `/auth/signin` (HOS-2766, D-1, spec §6.11).
 *
 * The admin keeps its own Better Auth session, separate from the web's, so it
 * has its own login page. It uses `SignInForm` from `@repo/auth-ui` against the
 * admin auth client: email and password only (no social login, no sign-up,
 * D-2). "Forgot your password?" reuses the web flow with a callback back here
 * (D-3).
 *
 * - `?redirect=` (set by the `_authed` guard) is honoured only when it is a
 *   relative admin path; anything else lands on `/pendientes`.
 * - Errors are mapped to translated messages by `resolveAdminSignInError`.
 * - An already signed-in admin never sees this page: the `/auth` layout
 *   (`routes/auth.tsx`) redirects every `/auth/*` but `forbidden` and
 *   `change-password` to `/` when a session exists.
 *
 * @module routes/auth/signin
 */

import { SignInForm } from '@repo/auth-ui';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { BrandWordmark } from '@/components/brand/BrandWordmark';
import { env } from '@/env';
import { useTranslations } from '@/hooks/use-translations';
import { signIn } from '@/lib/auth-client';
import { resolveAdminSignInError } from '@/lib/auth-signin-errors';
import { buildAdminForgotPasswordHref, sanitizeSigninRedirect } from '@/lib/auth-signin-redirect';
import { type AuthBackgroundImage, getRandomAuthImage } from '../../utils/auth-images';

const searchSchema = z.object({
    redirect: z.string().optional().catch(undefined)
});

export const Route = createFileRoute('/auth/signin')({
    validateSearch: searchSchema,
    component: SignInPage
});

/**
 * SignInPage Component.
 * Twin-panel layout matching the forbidden page.
 */
function SignInPage(): React.JSX.Element {
    const { t, tPlural, locale } = useTranslations();
    const { redirect } = Route.useSearch();

    const [isClient, setIsClient] = useState(false);
    const [backgroundImage, setBackgroundImage] = useState<AuthBackgroundImage | null>(null);

    useEffect(() => {
        setIsClient(true);
        setBackgroundImage(getRandomAuthImage());
    }, []);

    const redirectTo = sanitizeSigninRedirect({ redirect });
    const adminUrl = env.VITE_ADMIN_URL;
    const forgotPasswordHref = adminUrl
        ? buildAdminForgotPasswordHref({ siteUrl: env.VITE_SITE_URL, adminUrl, locale })
        : undefined;

    const resolveErrorMessage = (error: Parameters<typeof resolveAdminSignInError>[0]['error']) => {
        const resolved = resolveAdminSignInError({ error });
        // `accountLocked` ships `_one`/`_other` forms keyed by the remaining minutes.
        return resolved.params
            ? tPlural(resolved.key, resolved.params.minutes, resolved.params)
            : t(resolved.key);
    };

    return (
        <div className="min-h-screen bg-gradient-to-br from-cyan-50 via-emerald-50 to-blue-100 dark:from-cyan-950 dark:via-emerald-950 dark:to-blue-950">
            <div className="flex min-h-screen">
                {/* Left side - Image */}
                <div className="relative hidden overflow-hidden lg:flex lg:w-1/2">
                    <div className="absolute inset-0 bg-gradient-to-t from-cyan-900/50 to-emerald-600/30" />
                    {isClient && backgroundImage ? (
                        <>
                            <img
                                src={backgroundImage.src}
                                alt={backgroundImage.alt}
                                className="h-full w-full object-cover"
                            />
                            <div className="absolute bottom-8 left-8 text-white">
                                <p className="mt-1 text-cyan-200 text-sm opacity-80 dark:text-cyan-400">
                                    {backgroundImage.location}
                                </p>
                            </div>
                        </>
                    ) : (
                        <div className="h-full w-full animate-pulse bg-gradient-to-br from-cyan-200 to-emerald-200" />
                    )}
                </div>

                {/* Right side - Sign-in form */}
                <div className="flex w-full items-center justify-center px-6 py-12 lg:w-1/2">
                    <div className="w-full max-w-md space-y-8">
                        <div className="text-center">
                            <div className="mb-6 flex justify-center">
                                <BrandWordmark size="lg" />
                            </div>
                        </div>

                        <div
                            data-testid="signin-card"
                            className="rounded-xl border bg-card p-8 shadow-lg"
                        >
                            <div className="mb-6 text-center">
                                <h1 className="mb-2 font-bold text-2xl text-foreground">
                                    {t('admin-pages.auth.signin.title')}
                                </h1>
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-pages.auth.signin.subtitle')}
                                </p>
                            </div>

                            <SignInForm
                                signIn={signIn}
                                showOAuth={false}
                                redirectTo={redirectTo}
                                forgotPasswordHref={forgotPasswordHref}
                                resolveErrorMessage={resolveErrorMessage}
                            />
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
