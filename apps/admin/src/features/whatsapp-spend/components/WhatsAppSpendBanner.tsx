/**
 * Admin-wide notice that the WhatsApp spend crossed a threshold this month
 * (HOS-3020). Only staff with `AI_SETTINGS_MANAGE` ask for it. Closing it lasts
 * for the browser session, and a newer alert shows it again.
 */
import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { formatUsd } from '../format';
import { useWhatsAppSpendQuery } from '../hooks';

/** `sessionStorage` key holding the closed alert. */
export const SPEND_BANNER_DISMISSED_KEY = 'hospeda-admin-whatsapp-spend-dismissed';

/** Reads the closed alert; storage can be unavailable. */
function readDismissed(): string | null {
    try {
        return sessionStorage.getItem(SPEND_BANNER_DISMISSED_KEY);
    } catch {
        return null;
    }
}

export function WhatsAppSpendBanner() {
    const { t, locale } = useTranslations();
    const allowed = useHasPermission(PermissionEnum.AI_SETTINGS_MANAGE);
    const { data } = useWhatsAppSpendQuery({ enabled: allowed });
    const [dismissed, setDismissed] = useState(readDismissed);

    const alerts = data?.alerts ?? [];
    if (!allowed || !data || alerts.length === 0) return null;

    // Alerts come lowest threshold first: the last one is the highest crossed.
    const highest = Math.max(...alerts.map((alert) => alert.thresholdMicroUsd));
    const signature = `${data.month}:${alerts.length}:${highest}`;
    if (dismissed === signature) return null;

    const close = () => {
        try {
            sessionStorage.setItem(SPEND_BANNER_DISMISSED_KEY, signature);
        } catch {
            // Without storage the notice just comes back on the next load.
        }
        setDismissed(signature);
    };

    const message =
        highest === 0
            ? t('admin-pages.whatsappSpend.banner.unpriced')
            : t('admin-pages.whatsappSpend.banner.threshold')
                  .replace('{{threshold}}', formatUsd({ microUsd: highest, locale }))
                  .replace(
                      '{{spend}}',
                      formatUsd({ microUsd: data.estimatedSpendMicroUsd, locale })
                  );

    return (
        <div
            role="alert"
            data-testid="whatsapp-spend-banner"
            className="flex flex-wrap items-center gap-3 border-destructive/40 border-b bg-destructive/10 px-4 py-2 text-sm"
        >
            <p className="flex-1">{message}</p>
            <Link
                to={ADMIN_ROUTES.whatsappSpend.list}
                className="font-medium underline"
            >
                {t('admin-pages.whatsappSpend.banner.view')}
            </Link>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={close}
            >
                {t('admin-pages.whatsappSpend.banner.close')}
            </Button>
        </div>
    );
}
