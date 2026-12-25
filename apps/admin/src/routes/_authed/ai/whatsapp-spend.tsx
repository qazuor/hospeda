/**
 * WhatsApp Spend Page (HOS-3020)
 *
 * Estimated Meta spend of the month and the alert settings.
 *
 * Route: /ai/whatsapp-spend
 * Guard: AI_SETTINGS_MANAGE permission
 */
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import {
    useWhatsAppSpendQuery,
    WhatsAppSpendSettingsForm,
    WhatsAppSpendSummary
} from '@/features/whatsapp-spend';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useTranslations } from '@/hooks/use-translations';
import { requireAiAccess } from '@/lib/ai-access';

export const Route = createFileRoute('/_authed/ai/whatsapp-spend')({
    beforeLoad: ({ context }) => requireAiAccess(context),
    component: WhatsAppSpendPage
});

function WhatsAppSpendPage() {
    const { t } = useTranslations();
    const status = useWhatsAppSpendQuery();
    const setting = usePlatformSetting({ key: 'whatsapp.spendAlert' });
    const save = useUpdatePlatformSetting({ key: 'whatsapp.spendAlert' });

    return (
        <SidebarPageLayout>
            <div className="max-w-3xl space-y-6">
                <div>
                    <h1 className="mb-2 font-bold text-2xl">
                        {t('admin-pages.whatsappSpend.title')}
                    </h1>
                    <p className="text-muted-foreground">
                        {t('admin-pages.whatsappSpend.description')}
                    </p>
                </div>
                {(status.isError || setting.isError) && (
                    <p
                        className="text-destructive text-sm"
                        role="alert"
                    >
                        {t('admin-pages.whatsappSpend.loadError')}
                    </p>
                )}
                {status.data && <WhatsAppSpendSummary status={status.data} />}
                {setting.data && (
                    <WhatsAppSpendSettingsForm
                        key={setting.data.row?.updatedAt ?? 'new'}
                        stored={setting.data.row?.value ?? null}
                        onSave={async (value) => {
                            await save.mutateAsync(value);
                            await status.refetch();
                        }}
                    />
                )}
            </div>
        </SidebarPageLayout>
    );
}
