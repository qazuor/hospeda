import { type IntegrationDeliveryStatus, PermissionEnum } from '@repo/schemas';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTranslations } from '@/hooks/use-translations';
import { ClientsPanel } from './ClientsPanel';
import { DeliveriesPanel } from './DeliveriesPanel';
import { QuarantinePanel } from './QuarantinePanel';

/** Section root (Plataforma → Integraciones): the clients tab and the quarantine tab. */
export function IntegrationsScreen({
    tab,
    status,
    onTabChange,
    onStatusChange
}: {
    readonly tab: string;
    readonly status: IntegrationDeliveryStatus | null;
    readonly onTabChange: (tab: string) => void;
    readonly onStatusChange: (status: IntegrationDeliveryStatus | null) => void;
}) {
    const { t } = useTranslations();
    return (
        <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_VIEW]}>
            <Tabs
                value={tab}
                onValueChange={onTabChange}
                className="space-y-4"
            >
                <TabsList>
                    <TabsTrigger value="clients">
                        {t('admin-integrations.tabs.clients')}
                    </TabsTrigger>
                    <TabsTrigger value="entregas">
                        {t('admin-integrations.tabs.deliveries')}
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
                <TabsContent value="entregas">
                    <DeliveriesPanel
                        key={status ?? ''}
                        statusFilter={{ value: status, onChange: onStatusChange }}
                    />
                </TabsContent>
            </Tabs>
        </PermissionGate>
    );
}
