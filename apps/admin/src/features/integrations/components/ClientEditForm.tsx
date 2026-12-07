import {
    type IntegrationEventType,
    PermissionEnum,
    UpdateIntegrationClientInputSchema
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { adminLogger } from '@/utils/logger';
import { useUpdateIntegrationClient } from '../hooks/useIntegrations';
import type { WireClientListItem } from '../types';
import { EventTypeCheckboxes } from './EventTypeCheckboxes';

/** Props of {@link ClientEditForm}. */
export type ClientEditFormProps = {
    readonly client: WireClientListItem;
};

/**
 * Edit form of a client (name, webhook URL, event types, active). Fields are
 * read-only and the save button is absent without INTEGRATION_CLIENT_MANAGE.
 */
export function ClientEditForm({ client }: ClientEditFormProps) {
    const { t } = useTranslations();
    const canManage = useHasPermission(PermissionEnum.INTEGRATION_CLIENT_MANAGE);
    const mutation = useUpdateIntegrationClient();
    const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

    const form = useForm({
        defaultValues: {
            name: client.name,
            webhookUrl: client.webhookUrl ?? '',
            eventTypes: [...client.eventTypes] as IntegrationEventType[],
            active: client.active
        },
        onSubmit: async ({ value }) => {
            setMessage(null);
            const webhookUrl = value.webhookUrl.trim();
            const parsed = UpdateIntegrationClientInputSchema.safeParse({
                name: value.name,
                webhookUrl: webhookUrl === '' ? null : webhookUrl,
                eventTypes: value.eventTypes,
                active: value.active
            });
            if (!parsed.success) {
                setMessage({ kind: 'error', text: t('admin-integrations.form.invalid') });
                return;
            }
            try {
                await mutation.mutateAsync({ id: client.id, body: parsed.data });
                setMessage({ kind: 'ok', text: t('admin-integrations.detail.saved') });
            } catch (error) {
                adminLogger.error('[ClientEditForm] update failed', {
                    error: error instanceof Error ? error.message : 'unknown'
                });
                setMessage({ kind: 'error', text: t('admin-integrations.detail.saveError') });
            }
        }
    });

    return (
        <form
            noValidate
            className="max-w-2xl space-y-4"
            data-testid="integration-edit-form"
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
        >
            <form.Field name="name">
                {(field) => (
                    <div className="space-y-1">
                        <Label htmlFor="integration-edit-name">
                            {t('admin-integrations.form.name')}
                        </Label>
                        <Input
                            id="integration-edit-name"
                            data-testid="integration-edit-name"
                            disabled={!canManage}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                        />
                    </div>
                )}
            </form.Field>
            <form.Field name="webhookUrl">
                {(field) => (
                    <div className="space-y-1">
                        <Label htmlFor="integration-edit-webhook">
                            {t('admin-integrations.form.webhookUrl')}
                        </Label>
                        <Input
                            id="integration-edit-webhook"
                            data-testid="integration-edit-webhook"
                            type="url"
                            disabled={!canManage}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                        />
                        <p className="text-muted-foreground text-xs">
                            {t('admin-integrations.form.webhookUrlHint')}
                        </p>
                    </div>
                )}
            </form.Field>
            <form.Field name="eventTypes">
                {(field) => (
                    <fieldset className="space-y-1">
                        <legend className="font-medium text-sm">
                            {t('admin-integrations.form.eventTypes')}
                        </legend>
                        <EventTypeCheckboxes
                            idPrefix="integration-edit-type"
                            disabled={!canManage}
                            value={field.state.value}
                            onChange={field.handleChange}
                        />
                    </fieldset>
                )}
            </form.Field>
            <form.Field name="active">
                {(field) => (
                    <div className="flex items-center gap-3">
                        <Switch
                            id="integration-edit-active"
                            data-testid="integration-edit-active"
                            disabled={!canManage}
                            checked={field.state.value}
                            onCheckedChange={field.handleChange}
                        />
                        <Label htmlFor="integration-edit-active">
                            {t('admin-integrations.form.active')}
                        </Label>
                    </div>
                )}
            </form.Field>
            <div className="space-y-1 text-sm">
                <p className="font-medium">{t('admin-integrations.detail.scopes')}</p>
                <p>
                    {client.scopes.map((scope) => (
                        <code
                            key={scope}
                            className="mr-2"
                        >
                            {scope}
                        </code>
                    ))}
                </p>
            </div>
            {message ? (
                <p
                    role={message.kind === 'error' ? 'alert' : 'status'}
                    className={message.kind === 'error' ? 'text-destructive text-sm' : 'text-sm'}
                >
                    {message.text}
                </p>
            ) : null}
            {canManage ? (
                <Button
                    type="submit"
                    data-testid="integration-edit-save"
                    disabled={mutation.isPending}
                >
                    {mutation.isPending
                        ? t('admin-integrations.common.saving')
                        : t('admin-integrations.common.save')}
                </Button>
            ) : null}
        </form>
    );
}
