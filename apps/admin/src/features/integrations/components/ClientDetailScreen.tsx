import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { RotateKind } from '../hooks/useIntegrations';
import { useIntegrationClients } from '../hooks/useIntegrations';
import { BackfillControl } from './BackfillControl';
import { ClientEditForm } from './ClientEditForm';
import { DeliveriesPanel } from './DeliveriesPanel';
import { RotateCredentialDialog } from './RotateCredentialDialog';
import { type RevealedCredentials, SecretRevealDialog } from './SecretRevealDialog';

/** Props of {@link ClientDetailScreen}. */
export type ClientDetailScreenProps = {
    readonly clientId: string;
};

/**
 * Client detail: settings tab (edit form, credential rotation, historical
 * backfill) and deliveries tab. The client is read from the list query, which
 * the admin API exposes as the only client read.
 */
export function ClientDetailScreen({ clientId }: ClientDetailScreenProps) {
    const { t, locale } = useTranslations();
    const query = useIntegrationClients();
    const [rotating, setRotating] = useState<RotateKind | null>(null);
    // Plaintext credentials live ONLY here, until the dialog closes.
    const [reveal, setReveal] = useState<RevealedCredentials | null>(null);
    const client = query.data?.items.find((item) => item.id === clientId);

    const formatDate = (value: string) =>
        new Intl.DateTimeFormat(locale, {
            dateStyle: 'short',
            timeStyle: 'short',
            hourCycle: 'h23'
        }).format(new Date(value));

    return (
        <PermissionGate permissions={[PermissionEnum.INTEGRATION_CLIENT_VIEW]}>
            <div
                className="space-y-4"
                data-testid="integration-client-detail"
            >
                <Link
                    to={ADMIN_ROUTES.integrations.list}
                    className="text-primary text-sm hover:underline"
                >
                    {t('admin-integrations.common.back')}
                </Link>
                {query.isLoading ? <p>{t('admin-integrations.common.loading')}</p> : null}
                {query.isError ? (
                    <div
                        role="alert"
                        className="space-y-2"
                    >
                        <p>{t('admin-integrations.common.loadError')}</p>
                        <Button
                            variant="outline"
                            onClick={() => void query.refetch()}
                        >
                            {t('admin-integrations.common.retry')}
                        </Button>
                    </div>
                ) : null}
                {query.data && !client ? <p>{t('admin-integrations.common.notFound')}</p> : null}
                {client ? (
                    <>
                        <h2 className="font-semibold text-xl">
                            {client.name} <code className="text-base">{client.slug}</code>
                        </h2>
                        <Tabs
                            defaultValue="settings"
                            className="space-y-4"
                        >
                            <TabsList>
                                <TabsTrigger value="settings">
                                    {t('admin-integrations.tabs.settings')}
                                </TabsTrigger>
                                <TabsTrigger value="deliveries">
                                    {t('admin-integrations.tabs.deliveries')}
                                </TabsTrigger>
                            </TabsList>
                            <TabsContent
                                value="settings"
                                className="space-y-6"
                            >
                                <ClientEditForm
                                    key={client.updatedAt}
                                    client={client}
                                />
                                <section className="space-y-2">
                                    <h3 className="font-medium">
                                        {t('admin-integrations.detail.credentialsTitle')}
                                    </h3>
                                    {client.previousApiKeyExpiresAt ? (
                                        <p className="text-sm">
                                            {t('admin-integrations.detail.graceActiveKey', {
                                                date: formatDate(client.previousApiKeyExpiresAt)
                                            })}
                                        </p>
                                    ) : null}
                                    {client.previousSigningSecretExpiresAt ? (
                                        <p className="text-sm">
                                            {t('admin-integrations.detail.graceActiveSecret', {
                                                date: formatDate(
                                                    client.previousSigningSecretExpiresAt
                                                )
                                            })}
                                        </p>
                                    ) : null}
                                    <PermissionGate
                                        permissions={[PermissionEnum.INTEGRATION_CLIENT_MANAGE]}
                                    >
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                variant="outline"
                                                data-testid="integration-rotate-key"
                                                onClick={() => setRotating('key')}
                                            >
                                                {t('admin-integrations.detail.rotateKey')}
                                            </Button>
                                            <Button
                                                variant="outline"
                                                data-testid="integration-rotate-secret"
                                                onClick={() => setRotating('secret')}
                                            >
                                                {t('admin-integrations.detail.rotateSecret')}
                                            </Button>
                                            <BackfillControl
                                                clientId={client.id}
                                                clientSlug={client.slug}
                                                clientName={client.name}
                                            />
                                        </div>
                                    </PermissionGate>
                                </section>
                            </TabsContent>
                            <TabsContent value="deliveries">
                                <DeliveriesPanel clientId={client.id} />
                            </TabsContent>
                        </Tabs>
                        <RotateCredentialDialog
                            clientId={client.id}
                            clientName={client.name}
                            kind={rotating}
                            onOpenChange={(open) => {
                                if (!open) setRotating(null);
                            }}
                            onRevealed={setReveal}
                        />
                        <SecretRevealDialog
                            reveal={reveal}
                            onClose={() => setReveal(null)}
                        />
                    </>
                ) : null}
            </div>
        </PermissionGate>
    );
}
