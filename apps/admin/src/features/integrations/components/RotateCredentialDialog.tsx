import {
    INTEGRATION_ROTATION_DEFAULT_GRACE_HOURS,
    INTEGRATION_ROTATION_MAX_GRACE_HOURS,
    RotateIntegrationClientCredentialInputSchema
} from '@repo/schemas';
import { z } from 'zod';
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
import { checkPayload, refusalOr, SubmitNotice, useAppForm } from '@/lib/forms';
import { adminLogger } from '@/utils/logger';
import { type RotateKind, useRotateIntegrationCredential } from '../hooks/useIntegrations';
import { FieldError } from './FieldError';
import type { RevealedCredentials } from './SecretRevealDialog';

/** Props of {@link RotateCredentialDialog}. */
export type RotateCredentialDialogProps = {
    readonly clientId: string;
    /** Which credential to rotate; null keeps the dialog closed. */
    /** Name of the client whose credential is rotated. */
    readonly clientName: string;
    readonly kind: RotateKind | null;
    readonly onOpenChange: (open: boolean) => void;
    /** Receives the freshly generated value(s) to show once. */
    readonly onRevealed: (reveal: RevealedCredentials) => void;
};

/**
 * Asks the grace period (0..168 hours, default 24) and rotates the API key or
 * the signing secret. Validated by `useAppForm`.
 */
export function RotateCredentialDialog({
    clientId,
    clientName,
    kind,
    onOpenChange,
    onRevealed
}: RotateCredentialDialogProps) {
    const { t } = useTranslations();
    const mutation = useRotateIntegrationCredential();
    const { form, formProps, noticeProps, errors, clearNotice, isSubmitting } = useAppForm({
        schema: z
            .object({ graceHours: z.string() })
            .transform(({ graceHours }) => ({
                graceHours: graceHours.trim() === '' ? Number.NaN : Number(graceHours)
            }))
            .superRefine(
                checkPayload({
                    schema: RotateIntegrationClientCredentialInputSchema,
                    t: t as (key: string, params?: Record<string, unknown>) => string,
                    message: t('admin-integrations.rotate.invalid')
                })
            )
            .transform(
                (body) => body as z.input<typeof RotateIntegrationClientCredentialInputSchema>
            )
            .pipe(RotateIntegrationClientCredentialInputSchema),
        defaultValues: { graceHours: String(INTEGRATION_ROTATION_DEFAULT_GRACE_HOURS) },
        onSave: async ({ graceHours }) => {
            if (!kind) return;
            const reveal = await mutation.mutateAsync({ id: clientId, kind, graceHours });
            onRevealed(
                kind === 'key'
                    ? { title: 'key', ...(reveal.apiKey ? { apiKey: reveal.apiKey } : {}) }
                    : {
                          title: 'secret',
                          ...(reveal.signingSecret ? { signingSecret: reveal.signingSecret } : {})
                      }
            );
            // Drop the mutation's own copy of the plaintext result.
            mutation.reset();
            form.reset();
            onOpenChange(false);
        },
        onSaveError: ({ error }) => {
            adminLogger.error('[RotateCredentialDialog] rotation failed', {
                error: error instanceof Error ? error.message : 'unknown'
            });
            return refusalOr({ error, t, fallback: t('admin-integrations.common.actionError') });
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: kind !== null,
        isDirty: () => form.state.isDirty,
        isPending: isSubmitting || mutation.isPending,
        onOpenChange: (open) => {
            if (!open) {
                clearNotice();
                form.reset();
            }
            onOpenChange(open);
        }
    });

    return (
        <Dialog
            open={kind !== null}
            onOpenChange={handleOpenChange}
        >
            <DialogContent data-testid="integration-rotate-dialog">
                <DialogHeader>
                    <DialogTitle>
                        {kind === 'secret'
                            ? t('admin-integrations.rotate.secretTitle')
                            : t('admin-integrations.rotate.keyTitle')}
                    </DialogTitle>
                    <DialogDescription>
                        {kind === 'secret'
                            ? t('admin-integrations.rotate.secretDescription')
                            : t('admin-integrations.rotate.keyDescription')}
                        <span className="mt-2 block font-medium">{clientName}</span>
                    </DialogDescription>
                </DialogHeader>
                <form
                    {...formProps}
                    className="space-y-4"
                >
                    <form.Field name="graceHours">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="integration-grace-hours">
                                    {t('admin-integrations.rotate.graceHours')}
                                </Label>
                                <Input
                                    id="integration-grace-hours"
                                    data-testid="integration-grace-hours"
                                    name="graceHours"
                                    aria-invalid={Boolean(errors.graceHours)}
                                    aria-describedby={
                                        errors.graceHours
                                            ? 'integration-grace-hours-error'
                                            : undefined
                                    }
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={INTEGRATION_ROTATION_MAX_GRACE_HOURS}
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                                <p className="text-muted-foreground text-xs">
                                    {t('admin-integrations.rotate.graceHint')}
                                </p>
                                <FieldError
                                    id="integration-grace-hours-error"
                                    message={errors.graceHours}
                                />
                            </div>
                        )}
                    </form.Field>
                    <SubmitNotice {...noticeProps} />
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
                            data-testid="integration-rotate-confirm"
                            disabled={isSubmitting || mutation.isPending}
                        >
                            {mutation.isPending
                                ? t('admin-integrations.rotate.rotating')
                                : t('admin-integrations.rotate.confirm')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
            {confirmDialog}
        </Dialog>
    );
}
