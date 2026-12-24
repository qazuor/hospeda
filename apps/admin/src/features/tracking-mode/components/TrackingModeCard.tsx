import en from '@repo/i18n/locales/en/admin-pages.json';
import es from '@repo/i18n/locales/es/admin-pages.json';
import pt from '@repo/i18n/locales/pt/admin-pages.json';
import { LoaderIcon } from '@repo/icons';
import { PermissionEnum, type TrackingMode } from '@repo/schemas';
import { useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useUserQuery } from '@/features/users/hooks/useUserQuery';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';

const COPY_BY_LOCALE = { es, en, pt } as const;

type CopyKey = keyof typeof es.systemSettings.critical.trackingMode;

/**
 * Picks a printable name out of an admin user record. Falls back to `null` so
 * the caller can show the id instead of nothing.
 */
function userLabel(user: Record<string, unknown> | undefined): string | null {
    if (!user) return null;
    for (const field of ['displayName', 'name', 'email'] as const) {
        const value = user[field];
        if (typeof value === 'string' && value.trim() !== '') return value;
    }
    return null;
}

/**
 * Switch for who the web measures with Umami (HOS-3216 §6.4): `consent` (only
 * visitors who accepted analytics cookies) or `all` (every visitor).
 *
 * Renders nothing unless the viewer holds `ANALYTICS_TRACKING_MODE_MANAGE`, so
 * it is absent from the DOM for everybody else (AC-4). Changing the mode always
 * goes through a confirmation dialog; the state shown is only ever what the api
 * confirmed, so a failed write never moves it (AC-5).
 */
export function TrackingModeCard() {
    const permissions = useUserPermissions();
    const canManage = permissions.includes(PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE);
    if (!canManage) return null;
    return <TrackingModeCardBody />;
}

function TrackingModeCardBody() {
    const { locale } = useTranslations();
    const query = usePlatformSetting({ key: 'analytics.trackingMode' });
    const mutation = useUpdatePlatformSetting({ key: 'analytics.trackingMode' });
    const [dialogOpen, setDialogOpen] = useState(false);
    const selectedLocale = locale === 'en' || locale === 'pt' ? locale : 'es';
    const translate = (key: CopyKey): string =>
        COPY_BY_LOCALE[selectedLocale].systemSettings.critical.trackingMode[key];

    const row = query.data?.row ?? null;
    const mode: TrackingMode = row?.value.mode ?? 'consent';
    const target: TrackingMode = mode === 'all' ? 'consent' : 'all';
    const author = useUserQuery(row?.updatedBy ?? '', { enabled: row !== null });
    const authorName = userLabel(author.data) ?? row?.updatedBy ?? '';
    const lastChanged = row
        ? translate('lastChanged')
              .replace(
                  '{{date}}',
                  new Intl.DateTimeFormat(selectedLocale, {
                      dateStyle: 'medium',
                      timeStyle: 'short'
                  }).format(new Date(row.updatedAt))
              )
              .replace('{{user}}', authorName)
        : translate('neverChanged');
    const actionLabel = translate(target === 'all' ? 'switchToAll' : 'switchToConsent');

    return (
        <Card data-testid="tracking-mode-card">
            <CardHeader>
                <CardTitle>{translate('title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <p className="text-muted-foreground text-sm">{translate('description')}</p>
                {query.isError ? (
                    <div
                        className="flex items-center gap-3"
                        role="alert"
                    >
                        <p className="text-destructive text-sm">{translate('readError')}</p>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="tracking-mode-retry"
                            onClick={() => void query.refetch()}
                        >
                            {translate('retry')}
                        </Button>
                    </div>
                ) : (
                    <div className="flex items-center gap-2">
                        <Badge
                            variant={mode === 'all' ? 'destructive' : 'default'}
                            data-testid="tracking-mode-status"
                        >
                            {translate(mode === 'all' ? 'statusAll' : 'statusConsent')}
                        </Badge>
                        <span
                            className="text-muted-foreground text-sm"
                            data-testid="tracking-mode-last-changed"
                        >
                            {lastChanged}
                        </span>
                    </div>
                )}
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground text-sm">
                    <li>{translate('modeConsentHelp')}</li>
                    <li>{translate('modeAllHelp')}</li>
                </ul>
                <p className="text-muted-foreground text-sm">{translate('help')}</p>
                {mutation.isError && (
                    <p
                        className="text-destructive text-sm"
                        role="alert"
                        data-testid="tracking-mode-save-error"
                    >
                        {translate('saveError')}
                    </p>
                )}
                <Button
                    type="button"
                    variant="outline"
                    data-testid="tracking-mode-toggle"
                    aria-label={translate(
                        target === 'all' ? 'switchToAllAria' : 'switchToConsentAria'
                    )}
                    disabled={query.isLoading || query.isError || mutation.isPending}
                    onClick={() => setDialogOpen(true)}
                >
                    {mutation.isPending && (
                        <LoaderIcon
                            className="mr-2 h-4 w-4 animate-spin"
                            aria-hidden="true"
                        />
                    )}
                    {actionLabel}
                </Button>
                <AlertDialog
                    open={dialogOpen}
                    onOpenChange={setDialogOpen}
                >
                    <AlertDialogContent data-testid="tracking-mode-confirm">
                        <AlertDialogHeader>
                            <AlertDialogTitle>{translate('title')}</AlertDialogTitle>
                            <AlertDialogDescription>
                                {translate(target === 'all' ? 'confirmAll' : 'confirmConsent')}
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{translate('cancel')}</AlertDialogCancel>
                            <AlertDialogAction
                                onClick={() => mutation.mutate({ mode: target })}
                                disabled={mutation.isPending}
                            >
                                {actionLabel}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </CardContent>
        </Card>
    );
}
