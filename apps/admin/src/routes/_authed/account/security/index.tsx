/**
 * Security Area Landing Page
 *
 * Entry point for the "Mi cuenta > Seguridad" section. Lists the action
 * available today (password change). The deferred features (2FA, active
 * sessions, login history, email change) no longer show a "coming soon"
 * disclosure (HOS-4178): they land with F5.84 and F5.102.
 */

import { ChevronRightIcon, LockIcon, ShieldIcon } from '@repo/icons';
import { createFileRoute, Link } from '@tanstack/react-router';
import { MainPageLayout } from '@/components/layout/MainPageLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';

export const Route = createFileRoute('/_authed/account/security/')({
    component: SecurityLandingPage
});

function SecurityLandingPage() {
    const { t } = useTranslations();

    return (
        <MainPageLayout title={t('admin-pages.security.title')}>
            <div className="mx-auto max-w-3xl space-y-6">
                <Card>
                    <CardHeader>
                        <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-500/10 dark:bg-blue-400/10">
                                <ShieldIcon className="h-5 w-5 text-blue-500" />
                            </div>
                            <div>
                                <CardTitle className="text-lg">
                                    {t('admin-pages.security.available.title')}
                                </CardTitle>
                                <p className="text-muted-foreground text-sm">
                                    {t('admin-pages.security.available.subtitle')}
                                </p>
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent>
                        <Link
                            to="/account/security/change-password"
                            className="flex items-center justify-between rounded-lg border bg-card p-4 transition-colors hover:bg-accent"
                        >
                            <div className="flex items-center gap-3">
                                <LockIcon className="h-5 w-5 text-muted-foreground" />
                                <div>
                                    <p className="font-medium text-sm">
                                        {t('admin-pages.security.changePassword.title')}
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        {t('admin-pages.security.changePassword.subtitle')}
                                    </p>
                                </div>
                            </div>
                            <ChevronRightIcon className="h-4 w-4 text-muted-foreground" />
                        </Link>
                    </CardContent>
                </Card>
            </div>
        </MainPageLayout>
    );
}
