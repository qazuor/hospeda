/**
 * Personal access links of the public stats page (HOS-3217 F2): issue one per
 * prospective client, see its openings, revoke it.
 *
 * Reachable from the sidebar under Platform → General settings.
 */

import type { TranslationKey } from '@repo/i18n';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AccessLinksPage } from '@/features/public-stats/components/AccessLinksPage';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/estadisticas-publicas/enlaces')({
    beforeLoad: ({ context }) => {
        requireAdminPermission(context, PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE);
    },
    component: AccessLinksRoute
});

function AccessLinksRoute() {
    const { t } = useTranslations();
    return (
        <SidebarPageLayout title={t('admin-pages.publicStats.links.title' as TranslationKey)}>
            <div className="mx-auto max-w-6xl">
                <AccessLinksPage />
            </div>
        </SidebarPageLayout>
    );
}
