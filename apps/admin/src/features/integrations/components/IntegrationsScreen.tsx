import { PermissionEnum } from '@repo/schemas';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTranslations } from '@/hooks/use-translations';
import { ClientsPanel } from './ClientsPanel';
import { QuarantinePanel } from './QuarantinePanel';

/** Section root (Plataforma → Integraciones): the clients tab and the quarantine tab. */
export function IntegrationsScreen() {
    const { t } = useTranslations();
    return (
        <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_VIEW]}>
            <Tabs
                defaultValue="clients"
                className="space-y-4"
            >
                <TabsList>
                    <TabsTrigger value="clients">
                        {t('admin-integrations.tabs.clients')}
                    </TabsTrigger>
                    <TabsTrigger value="quarantine">
                        {t('admin-integrations.tabs.quarantine')}
                    </TabsTrigger>
                </TabsList>
                <TabsContent value="clients">
                    <ClientsPanel />
                </TabsContent>
                <TabsContent value="quarantine">
                    <QuarantinePanel />
                </TabsContent>
            </Tabs>
        </PermissionGate>
    );
}
