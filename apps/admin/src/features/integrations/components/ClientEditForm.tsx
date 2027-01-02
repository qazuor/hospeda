import {
    type IntegrationEventType,
    PermissionEnum,
    UpdateIntegrationClientInputSchema
} from '@repo/schemas';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { checkPayload, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';
import { adminLogger } from '@/utils/logger';
import { useUpdateIntegrationClient } from '../hooks/useIntegrations';
import type { WireClientListItem } from '../types';
import { EventTypeCheckboxes } from './EventTypeCheckboxes';
import { FieldError } from './FieldError';

type EditFormValues = {
    name: string;
    webhookUrl: string;
    eventTypes: IntegrationEventType[];
    active: boolean;
};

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
    const [saved, setSaved] = useState(false);

    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema: z
            .custom<EditFormValues>()
            .transform((value) => {
                const webhookUrl = value.webhookUrl.trim();
                return {
                    name: value.name,
                    webhookUrl: webhookUrl === '' ? null : webhookUrl,
                    eventTypes: value.eventTypes,
                    active: value.active
                };
            })
            .superRefine(
                checkPayload({
                    schema: UpdateIntegrationClientInputSchema,
                    t: t as (key: string, params?: Record<string, unknown>) => string,
                    message: t('admin-integrations.form.invalid')
                })
            )
            .transform((body) => body as z.input<typeof UpdateIntegrationClientInputSchema>)
            .pipe(UpdateIntegrationClientInputSchema),
        defaultValues: {
            name: client.name,
            webhookUrl: client.webhookUrl ?? '',
            eventTypes: [...client.eventTypes] as IntegrationEventType[],
            active: client.active
        },
        resetOnSuccess: false,
        onSave: async (body) => {
            await mutation.mutateAsync({ id: client.id, body });
            setSaved(true);
        },
        onSaveError: ({ error }) => {
            adminLogger.error('[ClientEditForm] update failed', {
                error: error instanceof Error ? error.message : 'unknown'
            });
            return refusalOr({ error, t, fallback: t('admin-integrations.detail.saveError') });
        }
    });

    return (
        <form
            {...formProps}
            onSubmit={(event) => {
                setSaved(false);
                void formProps.onSubmit(event);
            }}
            className="max-w-2xl space-y-4"
            data-testid="integration-edit-form"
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
                            name="name"
                            aria-invalid={Boolean(errors.name)}
                            aria-describedby={
                                errors.name ? 'integration-edit-name-error' : undefined
                            }
                            disabled={!canManage}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                        />
                        <FieldError
                            id="integration-edit-name-error"
                            message={errors.name}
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
                            name="webhookUrl"
                            aria-invalid={Boolean(errors.webhookUrl)}
                            aria-describedby={
                                errors.webhookUrl ? 'integration-edit-webhook-error' : undefined
                            }
                            type="url"
                            disabled={!canManage}
                            value={field.state.value}
                            onChange={(event) => field.handleChange(event.target.value)}
                        />
                        <p className="text-muted-foreground text-xs">
                            {t('admin-integrations.form.webhookUrlHint')}
                        </p>
                        <FieldError
                            id="integration-edit-webhook-error"
                            message={errors.webhookUrl}
                        />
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
                            name={field.name}
                            groupLabel={t('admin-integrations.form.eventTypes')}
                            error={errors.eventTypes}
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
                            name="active"
                            aria-invalid={Boolean(errors.active)}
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
            <SubmitNotice {...noticeProps} />
            {saved ? (
                <p
                    role="status"
                    className="text-sm"
                >
                    {t('admin-integrations.detail.saved')}
                </p>
            ) : null}
            {canManage ? (
                <Button
                    type="submit"
                    data-testid="integration-edit-save"
                    disabled={isSubmitting || mutation.isPending}
                >
                    {mutation.isPending
                        ? t('admin-integrations.common.saving')
                        : t('admin-integrations.common.save')}
                </Button>
            ) : null}
        </form>
    );
}
