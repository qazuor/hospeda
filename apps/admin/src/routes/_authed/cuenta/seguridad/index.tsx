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
import { useState } from 'react';
import { MainPageLayout } from '@/components/layout/MainPageLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogTitle,
    DialogTrigger
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi } from '@/lib/api/client';

export const Route = createFileRoute('/_authed/cuenta/seguridad/')({
    component: SecurityLandingPage
});

function SecurityLandingPage() {
    const { t, tPlural } = useTranslations();
    const [confirming, setConfirming] = useState(false);
    const [pending, setPending] = useState(false);
    const [result, setResult] = useState<number | 'error' | null>(null);

    const revoke = async () => {
        if (pending) return;
        setPending(true);
        setResult(null);
        try {
            const { data } = await fetchApi<{ data: { revokedCount: number } }>({
                path: '/api/v1/admin/auth/sessions/revoke-others',
                method: 'POST'
            });
            setResult(data.data.revokedCount);
            setConfirming(false);
        } catch {
            setResult('error');
        } finally {
            setPending(false);
        }
    };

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
                            to="/cuenta/seguridad/cambiar-clave"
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
                <Card>
                    <CardHeader>
                        <CardTitle className="text-lg">
                            {t('admin-pages.security.revokeOthers.sectionTitle')}
                        </CardTitle>
                        <p className="text-muted-foreground text-sm">
                            {t('admin-pages.security.revokeOthers.subtitle')}
                        </p>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <Dialog
                            open={confirming}
                            onOpenChange={(open) => {
                                if (!pending) setConfirming(open);
                            }}
                        >
                            <DialogTrigger asChild>
                                <Button variant="outline">
                                    {t('admin-pages.security.revokeOthers.title')}
                                </Button>
                            </DialogTrigger>
                            <DialogContent>
                                <DialogTitle>
                                    {t('admin-pages.security.revokeOthers.title')}
                                </DialogTitle>
                                <DialogDescription>
                                    {t('admin-pages.security.revokeOthers.description')}
                                </DialogDescription>
                                {result === 'error' && (
                                    <p role="alert">
                                        {t('admin-pages.security.revokeOthers.error')}
                                    </p>
                                )}
                                <DialogFooter>
                                    <Button
                                        onClick={revoke}
                                        disabled={pending}
                                    >
                                        {t('admin-pages.security.revokeOthers.confirm')}
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                        {typeof result === 'number' && (
                            <p role="status">
                                {result === 0
                                    ? t('admin-pages.security.revokeOthers.empty')
                                    : tPlural('admin-pages.security.revokeOthers.result', result)}
                            </p>
                        )}
                    </CardContent>
                </Card>
            </div>
        </MainPageLayout>
    );
}
