import {
    INTEGRATION_ROTATION_DEFAULT_GRACE_HOURS,
    INTEGRATION_ROTATION_MAX_GRACE_HOURS,
    RotateIntegrationClientCredentialInputSchema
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
import { type RotateKind, useRotateIntegrationCredential } from '../hooks/useIntegrations';
import type { RevealedCredentials } from './SecretRevealDialog';

/** Props of {@link RotateCredentialDialog}. */
export type RotateCredentialDialogProps = {
    readonly clientId: string;
    /** Which credential to rotate; null keeps the dialog closed. */
    readonly kind: RotateKind | null;
    readonly onOpenChange: (open: boolean) => void;
    /** Receives the freshly generated value(s) to show once. */
    readonly onRevealed: (reveal: RevealedCredentials) => void;
};

/**
 * Asks the grace period (0..168 hours, default 24) and rotates the API key or
 * the signing secret. Validated with `schema.safeParse`, never `zodResolver`.
 */
export function RotateCredentialDialog({
    clientId,
    kind,
    onOpenChange,
    onRevealed
}: RotateCredentialDialogProps) {
    const { t } = useTranslations();
    const mutation = useRotateIntegrationCredential();
    const [error, setError] = useState<string | null>(null);

    const form = useForm({
        defaultValues: { graceHours: String(INTEGRATION_ROTATION_DEFAULT_GRACE_HOURS) },
        onSubmit: async ({ value }) => {
            if (!kind) return;
            setError(null);
            const parsed = RotateIntegrationClientCredentialInputSchema.safeParse({
                graceHours: value.graceHours.trim() === '' ? Number.NaN : Number(value.graceHours)
            });
            if (!parsed.success) {
                setError(t('admin-integrations.rotate.invalid'));
                return;
            }
            try {
                const reveal = await mutation.mutateAsync({
                    id: clientId,
                    kind,
                    graceHours: parsed.data.graceHours
                });
                onRevealed(
                    kind === 'key'
                        ? { title: 'key', ...(reveal.apiKey ? { apiKey: reveal.apiKey } : {}) }
                        : {
                              title: 'secret',
                              ...(reveal.signingSecret
                                  ? { signingSecret: reveal.signingSecret }
                                  : {})
                          }
                );
                // Drop the mutation's own copy of the plaintext result.
                mutation.reset();
                form.reset();
                onOpenChange(false);
            } catch (rotationError) {
                adminLogger.error('[RotateCredentialDialog] rotation failed', {
                    error: rotationError instanceof Error ? rotationError.message : 'unknown'
                });
                setError(t('admin-integrations.common.actionError'));
            }
        }
    });

    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: kind !== null,
        isDirty: () => form.state.isDirty,
        onOpenChange: (open) => {
            if (!open) {
                setError(null);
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
                    <form.Field name="graceHours">
                        {(field) => (
                            <div className="space-y-1">
                                <Label htmlFor="integration-grace-hours">
                                    {t('admin-integrations.rotate.graceHours')}
                                </Label>
                                <Input
                                    id="integration-grace-hours"
                                    data-testid="integration-grace-hours"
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
                            </div>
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
                            data-testid="integration-rotate-confirm"
                            disabled={mutation.isPending}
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
