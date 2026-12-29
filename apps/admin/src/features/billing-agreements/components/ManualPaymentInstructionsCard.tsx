import { ManualPaymentInstructionsValueSchema } from '@repo/schemas';
import { useForm, useStore } from '@tanstack/react-form';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { settingsErrorKey } from '../lib/settings-errors';
import { type DirtyReport, SettingsCardShell } from './SettingsCardShell';

const SETTING_KEY = 'billing.manualPaymentInstructions';
const MAX_LENGTH = ManualPaymentInstructionsValueSchema.shape.text.maxLength ?? 0;
const ID = 'manual-payment-instructions';

/** The one "how to pay" text every MANUAL agreement shows to its customer. */
export function ManualPaymentInstructionsCard({
    onDirtyReport
}: {
    readonly onDirtyReport: DirtyReport;
}) {
    const { t } = useTranslations();
    const query = usePlatformSetting({ key: SETTING_KEY });
    return (
        <SettingsCardShell
            title={t('admin-billing.agreements.settings.instructions.title')}
            description={t('admin-billing.agreements.settings.instructions.description')}
            query={{
                isPending: query.isPending,
                hasData: query.data !== undefined,
                error: query.error,
                retry: () => void query.refetch()
            }}
        >
            {query.data && (
                <InstructionsEditor
                    initial={query.data.row?.value.text ?? ''}
                    onDirtyReport={onDirtyReport}
                />
            )}
        </SettingsCardShell>
    );
}

function InstructionsEditor({
    initial,
    onDirtyReport
}: {
    readonly initial: string;
    readonly onDirtyReport: DirtyReport;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const update = useUpdatePlatformSetting({ key: SETTING_KEY });
    const form = useForm({
        defaultValues: { text: initial },
        onSubmit: async ({ value }) => {
            const parsed = ManualPaymentInstructionsValueSchema.safeParse(value);
            if (!parsed.success) return;
            try {
                await update.mutateAsync(parsed.data);
            } catch {
                // `update.error` shows it; what was typed stays in the form.
                return;
            }
            form.reset(parsed.data);
            addToast({
                message: t('admin-billing.agreements.settings.saved'),
                variant: 'success'
            });
        }
    });
    onDirtyReport(() => form.state.values.text !== form.options.defaultValues?.text);
    // TYPE-WORKAROUND: the form and `useStore` get their store type from different versions.
    const formStore = form.store as unknown as Parameters<typeof useStore>[0];
    type FormState = typeof form.state;
    const values = useStore(formStore, (state) => (state as FormState).values);
    const isSaving = useStore(formStore, (state) => (state as FormState).isSubmitting);
    const tooLong = !ManualPaymentInstructionsValueSchema.safeParse(values).success;
    const submit = (event: FormEvent) => {
        event.preventDefault();
        void form.handleSubmit();
    };

    return (
        <form
            noValidate
            className="space-y-3"
            onSubmit={submit}
        >
            <Label htmlFor={ID}>{t('admin-billing.agreements.settings.instructions.label')}</Label>
            <form.Field name="text">
                {(field) => (
                    <Textarea
                        id={ID}
                        rows={8}
                        value={field.state.value}
                        disabled={isSaving}
                        aria-invalid={tooLong}
                        aria-describedby={tooLong ? `${ID}-help ${ID}-error` : `${ID}-help`}
                        onChange={(event) => field.handleChange(event.target.value)}
                    />
                )}
            </form.Field>
            <div
                id={`${ID}-help`}
                className="space-y-1 text-muted-foreground text-sm"
            >
                <p>{t('admin-billing.agreements.settings.instructions.help')}</p>
                <p>{t('admin-billing.agreements.settings.instructions.emptyHelp')}</p>
                <p>
                    {t('admin-billing.agreements.settings.instructions.counter', {
                        count: values.text.length,
                        max: MAX_LENGTH
                    })}
                </p>
            </div>
            {tooLong && (
                <p
                    id={`${ID}-error`}
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t('admin-billing.agreements.settings.instructions.tooLong', {
                        max: MAX_LENGTH
                    })}
                </p>
            )}
            {update.isError && !tooLong && (
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t(settingsErrorKey({ error: update.error }))}
                </p>
            )}
            <Button
                type="submit"
                disabled={isSaving || tooLong}
            >
                {t(
                    isSaving
                        ? 'admin-billing.agreements.settings.saving'
                        : 'admin-billing.agreements.settings.instructions.save'
                )}
            </Button>
        </form>
    );
}
