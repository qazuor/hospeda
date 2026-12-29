import {
    AGREEMENT_DEFAULTS,
    type AgreementDefaultsValue,
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '@repo/schemas';
import { useForm, useStore } from '@tanstack/react-form';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import {
    type AgreementDefaultsField,
    parseDefaultsForm,
    toDefaultsForm
} from '../lib/agreement-defaults-form';
import { formatAgreementAmount } from '../lib/agreement-format';
import { settingsErrorKey } from '../lib/settings-errors';
import { type DirtyReport, SettingsCardShell } from './SettingsCardShell';

const SETTING_KEY = 'billing.agreementDefaults';
const FIELDS = [
    'defaultGraceDays',
    'maxCharge',
    'linkExpiryDays',
    'applyingStaleHours'
] as const satisfies readonly AgreementDefaultsField[];

/** The values the agreement wizard prefills and the limits agreements use. */
export function AgreementDefaultsCard({ onDirtyReport }: { readonly onDirtyReport: DirtyReport }) {
    const { t } = useTranslations();
    const query = usePlatformSetting({ key: SETTING_KEY });
    return (
        <SettingsCardShell
            title={t('admin-billing.agreements.settings.defaults.title')}
            description={t('admin-billing.agreements.settings.defaults.description')}
            query={{
                isPending: query.isPending,
                hasData: query.data !== undefined,
                error: query.error,
                retry: () => void query.refetch()
            }}
        >
            {query.data && (
                <DefaultsEditor
                    initial={query.data.row?.value ?? AGREEMENT_DEFAULTS}
                    onDirtyReport={onDirtyReport}
                />
            )}
        </SettingsCardShell>
    );
}

function DefaultsEditor({
    initial,
    onDirtyReport
}: {
    readonly initial: AgreementDefaultsValue;
    readonly onDirtyReport: DirtyReport;
}) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const update = useUpdatePlatformSetting({ key: SETTING_KEY });
    const [submitted, setSubmitted] = useState(false);
    const form = useForm({
        defaultValues: toDefaultsForm({ value: initial }),
        onSubmit: async ({ value }) => {
            setSubmitted(true);
            const parsed = parseDefaultsForm({ form: value });
            if (!parsed.value) return;
            try {
                await update.mutateAsync(parsed.value);
            } catch {
                // `update.error` shows it; what was typed stays in the form.
                return;
            }
            form.reset(toDefaultsForm({ value: parsed.value }));
            setSubmitted(false);
            addToast({
                message: t('admin-billing.agreements.settings.saved'),
                variant: 'success'
            });
        }
    });
    onDirtyReport(
        () => JSON.stringify(form.state.values) !== JSON.stringify(form.options.defaultValues)
    );
    // TYPE-WORKAROUND: the form and `useStore` get their store type from different versions.
    const formStore = form.store as unknown as Parameters<typeof useStore>[0];
    type FormState = typeof form.state;
    const values = useStore(formStore, (state) => (state as FormState).values);
    const isSaving = useStore(formStore, (state) => (state as FormState).isSubmitting);
    const { invalid } = parseDefaultsForm({ form: values });
    const hints = {
        defaultGraceDays: t('admin-billing.agreements.settings.defaults.errors.defaultGraceDays'),
        maxCharge: t('admin-billing.agreements.settings.defaults.errors.maxCharge', {
            min: formatAgreementAmount({ amountMinor: PROVIDER_AMOUNT_FLOOR_MINOR }),
            max: formatAgreementAmount({ amountMinor: PROVIDER_AMOUNT_CEILING_MINOR })
        }),
        linkExpiryDays: t('admin-billing.agreements.settings.defaults.errors.linkExpiryDays'),
        applyingStaleHours: t(
            'admin-billing.agreements.settings.defaults.errors.applyingStaleHours'
        )
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        void form.handleSubmit();
    };

    return (
        <form
            noValidate
            className="space-y-4"
            onSubmit={submit}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                {FIELDS.map((name) => {
                    const id = `agreement-default-${name}`;
                    const isInvalid = submitted && (invalid as readonly string[]).includes(name);
                    return (
                        <div
                            key={name}
                            className="space-y-1"
                        >
                            <Label htmlFor={id}>
                                {t(`admin-billing.agreements.settings.defaults.fields.${name}`)}
                            </Label>
                            <form.Field name={name}>
                                {(field) => (
                                    <Input
                                        id={id}
                                        inputMode={name === 'maxCharge' ? 'decimal' : 'numeric'}
                                        value={field.state.value}
                                        disabled={isSaving}
                                        aria-invalid={isInvalid}
                                        aria-describedby={isInvalid ? `${id}-error` : undefined}
                                        onChange={(event) => field.handleChange(event.target.value)}
                                    />
                                )}
                            </form.Field>
                            {isInvalid && (
                                <p
                                    id={`${id}-error`}
                                    role="alert"
                                    className="text-destructive text-sm"
                                >
                                    {hints[name]}
                                </p>
                            )}
                        </div>
                    );
                })}
            </div>
            {update.isError && (
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t(settingsErrorKey({ error: update.error }))}
                </p>
            )}
            <Button
                type="submit"
                disabled={isSaving}
            >
                {t(
                    isSaving
                        ? 'admin-billing.agreements.settings.saving'
                        : 'admin-billing.agreements.settings.defaults.save'
                )}
            </Button>
        </form>
    );
}
