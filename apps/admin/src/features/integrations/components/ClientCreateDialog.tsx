import {
    CreateIntegrationClientInputSchema,
    INTEGRATION_CLIENT_SCOPES,
    INTEGRATION_EVENT_TYPES,
    type IntegrationClientScope,
    type IntegrationEventType
} from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { adminLogger } from '@/utils/logger';
import { useCreateIntegrationClient } from '../hooks/useIntegrations';
import { EventTypeCheckboxes } from './EventTypeCheckboxes';
import type { RevealedCredentials } from './SecretRevealDialog';

type CreateFormValues = {
    slug: string;
    name: string;
    webhookUrl: string;
    eventTypes: IntegrationEventType[];
    scopes: IntegrationClientScope[];
};

const INITIAL_VALUES: CreateFormValues = {
    slug: '',
    name: '',
    webhookUrl: '',
    eventTypes: [...INTEGRATION_EVENT_TYPES],
    scopes: [...INTEGRATION_CLIENT_SCOPES]
};

/** Props of {@link ClientCreateDialog}. */
export type ClientCreateDialogProps = {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    /** Receives the one-time credentials of the new client. */
    readonly onCreated: (reveal: RevealedCredentials) => void;
};

/** Create form of an integration client. Event types default to all, scopes to both. */
export function ClientCreateDialog({ open, onOpenChange, onCreated }: ClientCreateDialogProps) {
    const { t } = useTranslations();
    const mutation = useCreateIntegrationClient();
    const [error, setError] = useState<string | null>(null);

    const form = useForm({
        defaultValues: INITIAL_VALUES,
        onSubmit: async ({ value }) => {
            setError(null);
            const webhookUrl = value.webhookUrl.trim();
            const parsed = CreateIntegrationClientInputSchema.safeParse({
                slug: value.slug.trim(),
                name: value.name,
                webhookUrl: webhookUrl === '' ? null : webhookUrl,
                eventTypes: value.eventTypes,
                scopes: value.scopes
            });
            if (!parsed.success) {
                setError(t('admin-integrations.form.invalid'));
                return;
            }
            try {
                const reveal = await mutation.mutateAsync(parsed.data);
                onCreated({
                    title: 'created',
                    ...(reveal.apiKey ? { apiKey: reveal.apiKey } : {}),
                    ...(reveal.signingSecret ? { signingSecret: reveal.signingSecret } : {})
                });
                // Drop the mutation's own copy of the plaintext result.
                mutation.reset();
                form.reset();
                onOpenChange(false);
            } catch (createError) {
                adminLogger.error('[ClientCreateDialog] create failed', {
                    error: createError instanceof Error ? createError.message : 'unknown'
                });
                setError(t('admin-integrations.form.createError'));
            }
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => form.state.isDirty,
        onOpenChange: (next) => {
            if (!next) {
                setError(null);
                form.reset();
            }
            onOpenChange(next);
        }
    });
    return (
        <Dialog
            open={open}
            onOpenChange={handleOpenChange}
        >
            <DialogContent
                className="max-h-[90dvh] overflow-y-auto"
                data-testid="integration-create-dialog"
            >
                <DialogHeader>
                    <DialogTitle>{t('admin-integrations.form.createTitle')}</DialogTitle>
                    <DialogDescription>
                        {t('admin-integrations.form.createDescription')}
                    </DialogDescription>
                </DialogHeader>
                <form
                    noValidate
                    className="space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void form.handleSubmit();
                    }}
                >
                    <form.Field name="slug">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="integration-slug">
                                    {t('admin-integrations.form.slug')}
                                </Label>
                                <Input
                                    id="integration-slug"
                                    data-testid="integration-slug"
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                                <p className="text-muted-foreground text-xs">
                                    {t('admin-integrations.form.slugHint')}
                                </p>
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="name">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="integration-name">
                                    {t('admin-integrations.form.name')}
                                </Label>
                                <Input
                                    id="integration-name"
                                    data-testid="integration-name"
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                            </div>
                        )}
                    </form.Field>
                    <form.Field name="webhookUrl">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="integration-webhook-url">
                                    {t('admin-integrations.form.webhookUrl')}
                                </Label>
                                <Input
                                    id="integration-webhook-url"
                                    data-testid="integration-webhook-url"
                                    type="url"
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
                                    idPrefix="integration-create-type"
                                    value={field.state.value}
                                    onChange={field.handleChange}
                                />
                            </fieldset>
                        )}
                    </form.Field>
                    <form.Field name="scopes">
                        {(field) => (
                            <fieldset className="space-y-1">
                                <legend className="font-medium text-sm">
                                    {t('admin-integrations.form.scopes')}
                                </legend>
                                {INTEGRATION_CLIENT_SCOPES.map((scope) => (
                                    <label
                                        key={scope}
                                        htmlFor={`integration-scope-${scope}`}
                                        className="flex items-center gap-2 text-sm"
                                    >
                                        <input
                                            id={`integration-scope-${scope}`}
                                            type="checkbox"
                                            checked={field.state.value.includes(scope)}
                                            onChange={(event) =>
                                                field.handleChange(
                                                    INTEGRATION_CLIENT_SCOPES.filter((candidate) =>
                                                        candidate === scope
                                                            ? event.target.checked
                                                            : field.state.value.includes(candidate)
                                                    )
                                                )
                                            }
                                        />
                                        {t(`admin-integrations.scopes.${scope}`)}
                                    </label>
                                ))}
                            </fieldset>
                        )}
                    </form.Field>
                    {error ? (
                        <p
                            role="alert"
                            className="text-destructive text-sm"
                        >
                            {error}
                        </p>
                    ) : null}
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                        >
                            {t('admin-integrations.common.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            data-testid="integration-create-submit"
                            disabled={mutation.isPending}
                        >
                            {mutation.isPending
                                ? t('admin-integrations.form.creating')
                                : t('admin-integrations.form.create')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
