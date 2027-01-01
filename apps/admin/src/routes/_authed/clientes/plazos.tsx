import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { DeadlinesScreen } from '@/features/billing-deadlines/components/DeadlinesScreen';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/clientes/plazos')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.MAINTENANCE_MODE_WRITE),
    component: DeadlinesPage
});

function DeadlinesPage() {
    const { t } = useTranslations();
    return (
        <ScreenShell
            title={t('admin-billing.deadlinesEditor.title')}
            permissions={{ required: PermissionEnum.MAINTENANCE_MODE_WRITE, granted: true }}
        >
            <DeadlinesScreen />
        </ScreenShell>
    );
}
