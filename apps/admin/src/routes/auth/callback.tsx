/**
 * OAuth callback route.
 *
 * With Better Auth, OAuth callbacks are handled by the API at
 * /api/auth/callback/:provider. This route serves as a landing page
 * that redirects to the dashboard after successful OAuth authentication.
 */

import { LoaderIcon } from '@repo/icons';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { useSession } from '@/lib/auth-client';
import { invalidateAuthSession } from '@/lib/auth-session-cache';
import { ADMIN_HOME_PATH } from '@/lib/nav/admin-home-path';

export const Route = createFileRoute('/auth/callback')({
    component: AuthCallbackPage
});

/**
 * OAuth callback page that redirects after authentication
 */
function AuthCallbackPage(): React.JSX.Element {
    const router = useRouter();
    const { t } = useTranslations();
    const { data: session, isPending } = useSession();

    useEffect(() => {
        if (isPending) return;
        invalidateAuthSession();

        if (session?.user) {
            // Authenticated, redirect to the panel home (HOS-4206: one place
            // defines it — ADMIN_HOME_PATH, never a dashboard literal).
            if (typeof window !== 'undefined') {
                window.location.href = ADMIN_HOME_PATH;
            }
        } else {
            // Not authenticated. SPEC-182: the admin no longer hosts its own
            // signin — navigate to the admin root, where the _authed guard
            // redirects on to the unified web signin.
            router.navigate({ to: '/' });
        }
    }, [isPending, session, router]);

    return (
        <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-cyan-50 via-emerald-50 to-blue-100 dark:from-cyan-950 dark:via-emerald-950 dark:to-blue-950">
            <div className="text-center">
                <LoaderIcon className="mx-auto mb-4 h-8 w-8 animate-spin text-primary" />
                <p className="text-muted-foreground">{t('admin-pages.auth.callback.completing')}</p>
            </div>
        </div>
    );
}
