import { resolveValidationMessage, type TranslationKey } from '@repo/i18n';
import { AlertCircleIcon } from '@repo/icons';
import {
    COMMERCIAL_PROPOSAL_DEFAULTS,
    COMMERCIAL_PROPOSAL_LOCALES,
    type CommercialProposalDefaults,
    CommercialProposalDefaultsSchema,
    type CommercialProposalLocale,
    PermissionEnum,
    PROPOSAL_CONDITIONS_MAX_LENGTH,
    PROPOSAL_MAX_VALIDITY_DAYS,
    PROPOSAL_MIN_VALIDITY_DAYS
} from '@repo/schemas';
import { useForm, useStore } from '@tanstack/react-form';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import type { ProposalNumber } from '../lib/proposal-form-numbers';
import { ProposalNumberInput } from './builder/ProposalNumberInput';

const SETTING_KEY = 'commercial.proposalDefaults';

/** The form keeps the text of an invalid number, which the saved setting cannot hold. */
interface SettingsForm {
    readonly validityDays: ProposalNumber;
    readonly conditions: CommercialProposalDefaults['conditions'];
}

/** Message key of the first problem of each language. */
type ConditionErrors = Partial<Record<CommercialProposalLocale, string>>;

function findConditionErrors({ values }: { readonly values: SettingsForm }): ConditionErrors {
    const result = CommercialProposalDefaultsSchema.shape.conditions.safeParse(values.conditions);
    if (result.success) return {};
    const errors: ConditionErrors = {};
    for (const { path, message } of result.error.issues) {
        const locale = path[0] as CommercialProposalLocale;
        errors[locale] ??= message;
    }
    return errors;
}

/** Default validity and general conditions that a new proposal starts with. */
export function ProposalSettingsPage() {
    const { t } = useTranslations();
    return (
        <PermissionGate
            permissions={[PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]}
            fallback={<p role="alert">{t('admin-commercial-proposals.common.forbidden')}</p>}
        >
            <SettingsLoader />
        </PermissionGate>
    );
}

function SettingsLoader() {
    const { t } = useTranslations();
    const query = usePlatformSetting({ key: SETTING_KEY });
    if (query.isPending)
        return <p role="status">{t('admin-commercial-proposals.settings.loading')}</p>;
    // Saving over values that could not be read would erase the stored texts.
    if (!query.data)
        return (
            <QueryErrorState
                error={query.error}
                title={t('admin-commercial-proposals.settings.loadError')}
                onRetry={() => void query.refetch()}
            />
        );
    return <SettingsEditor initial={query.data.row?.value ?? COMMERCIAL_PROPOSAL_DEFAULTS} />;
}

function SettingsEditor({ initial }: { readonly initial: CommercialProposalDefaults }) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const update = useUpdatePlatformSetting({ key: SETTING_KEY });
    const [tab, setTab] = useState<CommercialProposalLocale>('es');
    const [failedSaves, setFailedSaves] = useState(0);
    const needsFocus = useRef(false);
    const formRef = useRef<HTMLFormElement>(null);
    const markFailedSave = () => {
        needsFocus.current = true;
        setFailedSaves((count) => count + 1);
    };
    const defaultValues: SettingsForm = initial;
    const form = useForm({
        defaultValues,
        onSubmit: async ({ value }) => {
            const parsed = CommercialProposalDefaultsSchema.safeParse(value);
            if (!parsed.success) {
                const errors = findConditionErrors({ values: value });
                const failing = COMMERCIAL_PROPOSAL_LOCALES.find((locale) => errors[locale]);
                if (failing && !errors[tab]) setTab(failing);
                markFailedSave();
                return;
            }
            try {
                await update.mutateAsync(parsed.data);
            } catch {
                // `update.isError` shows it; what was typed stays in the form.
                markFailedSave();
                return;
            }
            form.reset(parsed.data);
            setFailedSaves(0);
            addToast({
                message: t('admin-commercial-proposals.settings.saved'),
                variant: 'success'
            });
        }
    });
    // TYPE-WORKAROUND: the form and `useStore` get their store type from different versions.
    const formStore = form.store as unknown as Parameters<typeof useStore>[0];
    type FormState = typeof form.state;
    const values = useStore(formStore, (state) => (state as FormState).values);
    const isSaving = useStore(formStore, (state) => (state as FormState).isSubmitting);
    const errors = findConditionErrors({ values });
    const isInvalid = !CommercialProposalDefaultsSchema.safeParse(values).success;

    // Takes the person to the first problem, once the fields can hold the focus again.
    useEffect(() => {
        if (failedSaves === 0 || isSaving || !needsFocus.current) return;
        // The tab mounts its content one render after it opens.
        const timer = setTimeout(() => {
            needsFocus.current = false;
            const target =
                formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
                formRef.current?.querySelector<HTMLElement>('[role="alert"]');
            target?.focus();
        }, 0);
        return () => clearTimeout(timer);
    }, [failedSaves, isSaving]);

    const submit = (event: FormEvent) => {
        event.preventDefault();
        void form.handleSubmit();
    };

    return (
        <form
            ref={formRef}
            className="space-y-6"
            noValidate
            onSubmit={submit}
        >
            <UnsavedChangesGuard
                isDirty={() =>
                    JSON.stringify(form.state.values) !== JSON.stringify(form.options.defaultValues)
                }
                isSaving={() => form.state.isSubmitting}
            />
            <p className="text-muted-foreground text-sm">
                {t('admin-commercial-proposals.settings.help')}
            </p>
            <Card>
                <CardHeader>
                    <CardTitle>{t('admin-commercial-proposals.settings.validityTitle')}</CardTitle>
                    <CardDescription>
                        {t('admin-commercial-proposals.settings.validityHelp', {
                            min: PROPOSAL_MIN_VALIDITY_DAYS,
                            max: PROPOSAL_MAX_VALIDITY_DAYS
                        })}
                    </CardDescription>
                </CardHeader>
                <CardContent className="max-w-xs space-y-1">
                    <Label htmlFor="proposal-validity">
                        {t('admin-commercial-proposals.settings.validityLabel')}
                    </Label>
                    <form.Field name="validityDays">
                        {(field) => (
                            <ProposalNumberInput
                                id="proposal-validity"
                                value={field.state.value}
                                min={PROPOSAL_MIN_VALIDITY_DAYS}
                                max={PROPOSAL_MAX_VALIDITY_DAYS}
                                disabled={isSaving}
                                onChange={(value) =>
                                    field.handleChange(value ?? { invalidText: '' })
                                }
                            />
                        )}
                    </form.Field>
                </CardContent>
            </Card>
            <Card>
                <CardHeader>
                    <CardTitle>
                        {t('admin-commercial-proposals.settings.conditionsTitle')}
                    </CardTitle>
                    <CardDescription>
                        {t('admin-commercial-proposals.settings.conditionsHelp')}
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Tabs
                        value={tab}
                        onValueChange={(value) => setTab(value as CommercialProposalLocale)}
                    >
                        <TabsList>
                            {COMMERCIAL_PROPOSAL_LOCALES.map((locale) => (
                                <TabsTrigger
                                    key={locale}
                                    value={locale}
                                >
                                    {t(`admin-commercial-proposals.settings.language.${locale}`)}
                                    {errors[locale] && (
                                        <>
                                            <AlertCircleIcon
                                                className="ml-1 h-4 w-4 text-destructive"
                                                aria-hidden="true"
                                            />
                                            <span className="sr-only">
                                                {' '}
                                                {t('admin-commercial-proposals.settings.tabError')}
                                            </span>
                                        </>
                                    )}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        {COMMERCIAL_PROPOSAL_LOCALES.map((locale) => (
                            <TabsContent
                                key={locale}
                                value={locale}
                            >
                                <form.Field name={`conditions.${locale}`}>
                                    {(field) => (
                                        <ConditionsField
                                            locale={locale}
                                            value={field.state.value}
                                            errorKey={errors[locale]}
                                            disabled={isSaving}
                                            onChange={field.handleChange}
                                        />
                                    )}
                                </form.Field>
                            </TabsContent>
                        ))}
                    </Tabs>
                </CardContent>
            </Card>
            {failedSaves > 0 && isInvalid && (
                <p
                    role="alert"
                    className="text-destructive text-sm"
                >
                    {t('admin-commercial-proposals.settings.invalid')}
                </p>
            )}
            {update.isError && !isInvalid && (
                <p
                    role="alert"
                    tabIndex={-1}
                    className="text-destructive text-sm"
                >
                    {t('admin-commercial-proposals.settings.saveError')}
                </p>
            )}
            <Button
                type="submit"
                disabled={isSaving}
            >
                {t(
                    isSaving
                        ? 'admin-commercial-proposals.settings.saving'
                        : 'admin-commercial-proposals.settings.save'
                )}
            </Button>
        </form>
    );
}

/** The conditions in one language, with its counter and what is wrong with them. */
function ConditionsField({
    locale,
    value,
    errorKey,
    disabled,
    onChange
}: {
    readonly locale: CommercialProposalLocale;
    readonly value: string;
    readonly errorKey: string | undefined;
    readonly disabled: boolean;
    readonly onChange: (value: string) => void;
}) {
    const { t } = useTranslations();
    const id = `proposal-conditions-${locale}`;
    const usesSpanish = locale !== 'es' && value.trim() === '';
    return (
        <div className="space-y-2">
            <Label htmlFor={id}>
                {t('admin-commercial-proposals.settings.conditionsLabel', {
                    language: t(`admin-commercial-proposals.settings.language.${locale}`)
                })}
            </Label>
            <Textarea
                id={id}
                lang={locale}
                rows={12}
                value={value}
                disabled={disabled}
                aria-invalid={errorKey !== undefined}
                aria-describedby={`${id}-status`}
                onChange={(event) => onChange(event.target.value)}
            />
            <div
                id={`${id}-status`}
                className="space-y-1 text-sm"
            >
                <p className="text-muted-foreground">
                    {t('admin-commercial-proposals.settings.counter', {
                        count: value.trim().length,
                        max: PROPOSAL_CONDITIONS_MAX_LENGTH
                    })}
                </p>
                {usesSpanish && <p>{t('admin-commercial-proposals.settings.spanishFallback')}</p>}
                {errorKey && (
                    <p className="text-destructive">
                        {resolveValidationMessage({
                            key: errorKey,
                            t: (key, params) => t(key as TranslationKey, params)
                        })}
                    </p>
                )}
            </div>
        </div>
    );
}
