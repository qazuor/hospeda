/**
 * AI Settings Page
 *
 * Manages system-wide AI configuration: provider toggles, per-feature routing,
 * model parameters, and cost ceilings. The form binds to the nested blob
 * contract served by `GET/PUT /api/v1/admin/ai/settings` (see
 * packages/schemas/src/entities/ai/ai-settings.schema.ts).
 *
 * This is a single-page settings surface (NOT 4-page CRUD), matching the
 * pattern established by `clientes/ajustes-de-cobro.tsx`.
 */

import { AlertCircleIcon, LoaderIcon, SaveIcon } from '@repo/icons';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
    type AiFeatureId,
    type AiProviderId,
    type AiSettingsValue,
    FEATURE_LABELS,
    useAiCredentialsQuery,
    useAiSettingsQuery,
    useUpdateAiSettingsMutation
} from '@/features/ai-settings';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { requireAiAccess } from '@/lib/ai-access';
import { describeError, getFriendlyErrorInfo, isApiContractError, reportError } from '@/lib/errors';
import { SubmitNotice, useAppForm } from '@/lib/forms';
import { menuTitle } from '@/lib/nav/menu-labels';
import {
    ALL_FEATURES,
    CLEARED_PARAM,
    DEFAULT_SETTINGS,
    getMaxTokensHint,
    toFormValues
} from './-components/ai-settings-features.utils';
import { aiSettingsFormSchema } from './-components/ai-settings-form-schema';
import {
    applyProviderToAllFeatures,
    buildModelOptions,
    buildProviderOptions,
    filterRenderableModels
} from './-components/ai-settings-provider.utils';
import { buildTouchedKey, type GuardedField } from './-components/ai-settings-save-guard.utils';

export const Route = createFileRoute('/_authed/ia/ajustes')({
    beforeLoad: ({ context }) => requireAiAccess(context),
    component: AiSettingsPage
});

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Loader: owns the settings query and mounts the form only once the stored values
 * are in hand (HOS-3033). TanStack Form reads `defaultValues` when it is created, so
 * creating it before the query resolves seeded it with defaults that then got
 * restored over the loaded values on the next render.
 */
function AiSettingsPage() {
    const { data: settingsResponse, isLoading, error } = useAiSettingsQuery();

    // Report load errors to Sentry
    useEffect(() => {
        if (error) {
            reportError({
                error,
                source: 'AiSettingsPage',
                tags: { feature: 'ai', surface: 'settings-load' }
            });
        }
    }, [error]);

    // A failed background refetch must not unmount a form that already has data:
    // the operator's unsaved edits would be lost. The error card is for "no data".
    if (error && !settingsResponse) {
        const friendlyError = getFriendlyErrorInfo(error);
        return (
            <SidebarPageLayout>
                <div className="space-y-6">
                    <div>
                        <h1 className="mb-2 font-bold text-2xl">
                            {menuTitle({ route: '/ia/ajustes' })}
                        </h1>
                        <p className="text-muted-foreground">
                            Gestiona los proveedores, ruteo de funciones y costos de IA.
                        </p>
                    </div>
                    <Card className="border-destructive/30 bg-destructive/5">
                        <CardContent className="py-8">
                            <div className="flex items-start gap-3">
                                <AlertCircleIcon className="mt-0.5 h-5 w-5 text-destructive" />
                                <div>
                                    <p className="font-medium text-destructive">
                                        {friendlyError.title}
                                    </p>
                                    <p className="mt-1 text-destructive text-sm">
                                        {friendlyError.description}
                                    </p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            </SidebarPageLayout>
        );
    }

    if (isLoading || !settingsResponse) {
        return (
            <SidebarPageLayout>
                <div className="flex items-center justify-center py-12">
                    <LoaderIcon className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
            </SidebarPageLayout>
        );
    }

    return <AiSettingsForm initialValues={toFormValues(settingsResponse.value)} />;
}

function AiSettingsForm({ initialValues }: { readonly initialValues: AiSettingsValue }) {
    const { t } = useTranslations();
    const { addToast } = useToast();

    const updateMutation = useUpdateAiSettingsMutation();
    const { data: credentials } = useAiCredentialsQuery();

    // `defaultValues` must stay equal to the form's own defaults: after a save the
    // form is reset to the saved values, and a stale option would restore the old
    // ones on the next render.
    const [defaults, setDefaults] = useState<AiSettingsValue>(initialValues);
    // Derive provider list from credentials (for feature routing dropdowns)
    const knownProviders = useMemo(() => {
        return (credentials ?? []).map((c) => c.providerId);
    }, [credentials]);

    // Build providerId -> models[] map from credential metadata
    const providerModels = useMemo(() => {
        const map: Record<string, string[]> = {};
        for (const cred of credentials ?? []) {
            const meta = cred.metadata as Record<string, unknown> | undefined;
            const models = meta?.models;
            if (Array.isArray(models)) {
                map[cred.providerId] = models.filter((m): m is string => typeof m === 'string');
            }
        }
        return map;
    }, [credentials]);

    // Selected provider for the "Apply to all features" bulk control (local
    // UI state, not a form field — the user still reviews and clicks
    // "Guardar" to persist).
    const [bulkProviderId, setBulkProviderId] = useState<AiProviderId>('stub');

    // HOS-3018: values loaded from the server, and the select fields the operator
    // actually edited since. Together they let the save guard refuse a payload that
    // changed something nobody touched.
    const baselineRef = useRef<AiSettingsValue>(initialValues);
    const touchedRef = useRef<Set<string>>(new Set());
    const markTouched = (featureId: AiFeatureId, field: GuardedField) => {
        touchedRef.current.add(buildTouchedKey({ featureId, field }));
    };

    const { form, formProps, noticeProps, errors, clearNotice, isSubmitting } = useAppForm({
        schema: aiSettingsFormSchema({
            // Read at submit time: both change without a render.
            baseline: () => baselineRef.current,
            touched: () => touchedRef.current,
            t: t as (key: string, params?: Record<string, unknown>) => string
        }),
        defaultValues: defaults,
        resetOnSuccess: false,
        onSave: async (body) => {
            const saved = await updateMutation.mutateAsync(body);
            baselineRef.current = toFormValues(saved.value);
            touchedRef.current.clear();
            const savedValues = toFormValues(saved.value);
            setDefaults(savedValues);
            form.reset(savedValues);
            addToast({
                title: 'Configuración guardada',
                message: 'La configuración de IA se actualizó correctamente.',
                variant: 'success'
            });
        },
        onSaveError: ({ error }) => {
            if (isApiContractError(error)) return undefined;
            return describeError({ error, t, fallback: 'No se pudo guardar la configuración.' });
        }
    });
    const saving = isSubmitting || updateMutation.isPending;
    /** The attributes of one control, and the label the notice names it by. */
    const control = (name: string, label: string) => ({
        name,
        'aria-label': label,
        'aria-invalid': Boolean(errors[name]),
        'aria-describedby': errors[name] ? `${name}-error` : undefined
    });
    const fieldMessage = (name: string) =>
        errors[name] ? (
            <p
                id={`${name}-error`}
                aria-hidden="true"
                className="mt-1 text-destructive text-xs"
            >
                {errors[name]}
            </p>
        ) : null;

    return (
        <SidebarPageLayout>
            <form
                {...formProps}
                className="space-y-6"
            >
                {/* Header + Save */}
                <div className="flex items-center justify-between">
                    <div>
                        <h1 className="mb-2 font-bold text-2xl">
                            {menuTitle({ route: '/ia/ajustes' })}
                        </h1>
                        <p className="text-muted-foreground">
                            Gestiona los proveedores, ruteo de funciones y costos de IA.
                        </p>
                    </div>
                    <form.Subscribe selector={(state) => state.isDirty}>
                        {(isDirty) => (
                            <Button
                                type="submit"
                                disabled={!isDirty || saving}
                            >
                                {saving && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                                <SaveIcon className="mr-2 h-4 w-4" />
                                Guardar cambios
                            </Button>
                        )}
                    </form.Subscribe>
                </div>

                {/* ── Bulk provider apply ──────────────────────────────────────── */}
                <Card>
                    <CardHeader>
                        <CardTitle>Aplicar proveedor a todas las funciones</CardTitle>
                        <CardDescription>
                            Cambia el proveedor principal de las {ALL_FEATURES.length} funciones de
                            una sola vez. El modelo de cada función no se modifica.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <form.Subscribe selector={(state) => state.values.providers}>
                            {(providers) => {
                                const bulkOptions = buildProviderOptions({
                                    knownProviders,
                                    currentValue: bulkProviderId,
                                    providers: providers ?? {}
                                });

                                return (
                                    <div className="flex flex-wrap items-end gap-4">
                                        <div>
                                            <Label>Proveedor</Label>
                                            <Select
                                                value={bulkProviderId}
                                                onValueChange={(val) => {
                                                    // Radix emits '' spuriously (HOS-3018); never a real choice.
                                                    if (val) setBulkProviderId(val as AiProviderId);
                                                }}
                                            >
                                                <SelectTrigger className="mt-2 w-56">
                                                    <SelectValue placeholder="Seleccioná un proveedor..." />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {bulkOptions.map((option) => (
                                                        <SelectItem
                                                            key={option.value}
                                                            value={option.value}
                                                        >
                                                            {option.label}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => {
                                                applyProviderToAllFeatures({
                                                    form,
                                                    providerId: bulkProviderId,
                                                    featureIds: ALL_FEATURES
                                                });
                                                for (const id of ALL_FEATURES) {
                                                    markTouched(id, 'primaryProvider');
                                                }
                                            }}
                                        >
                                            Aplicar a todas las features
                                        </Button>
                                    </div>
                                );
                            }}
                        </form.Subscribe>
                    </CardContent>
                </Card>

                {/* ── Feature Routing Section ────────────────────────────────── */}
                {ALL_FEATURES.map((featureId) => (
                    <Card key={featureId}>
                        <CardHeader>
                            <CardTitle>{FEATURE_LABELS[featureId]}</CardTitle>
                            <CardDescription>
                                Configuración de ruteo, modelo y parámetros para{' '}
                                {FEATURE_LABELS[featureId].toLowerCase()}.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            {/* Enable/disable feature */}
                            <form.Field name={`features.${featureId}.enabled`}>
                                {(field) => (
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <Label htmlFor={`feature-${featureId}`}>
                                                Habilitado
                                            </Label>
                                            <p className="text-muted-foreground text-xs">
                                                Kill-switch: al desactivar, la función se inhabilita
                                                para todos los usuarios.
                                            </p>
                                        </div>
                                        <Switch
                                            id={`feature-${featureId}`}
                                            {...control(
                                                `features.${featureId}.enabled`,
                                                `${FEATURE_LABELS[featureId]}: Habilitado`
                                            )}
                                            checked={field.state.value}
                                            onCheckedChange={field.handleChange}
                                        />
                                    </div>
                                )}
                            </form.Field>

                            <div className="grid gap-6 md:grid-cols-2">
                                {/* Primary provider */}
                                <form.Field name={`features.${featureId}.primaryProvider`}>
                                    {(field) => (
                                        <form.Subscribe
                                            selector={(state) => state.values.providers}
                                        >
                                            {(providers) => {
                                                const providersMap = providers ?? {};
                                                const options = buildProviderOptions({
                                                    knownProviders,
                                                    currentValue: field.state.value ?? '',
                                                    providers: providersMap,
                                                    notListedSuffix: t(
                                                        'admin-pages.ai.settings.notListed'
                                                    )
                                                });
                                                const isStub = field.state.value === 'stub';
                                                const isProviderDisabled =
                                                    providersMap[field.state.value ?? '']
                                                        ?.enabled === false;

                                                return (
                                                    <div>
                                                        <Label>Proveedor principal</Label>
                                                        <Select
                                                            value={field.state.value}
                                                            onValueChange={(val) => {
                                                                // Radix emits '' when `value`
                                                                // changes before its native
                                                                // option registers (HOS-3018);
                                                                // it must never wipe the stored
                                                                // provider.
                                                                if (!val) return;
                                                                markTouched(
                                                                    featureId,
                                                                    'primaryProvider'
                                                                );
                                                                field.handleChange(
                                                                    val as AiProviderId
                                                                );
                                                            }}
                                                        >
                                                            <SelectTrigger
                                                                className="mt-2"
                                                                {...control(
                                                                    `features.${featureId}.primaryProvider`,
                                                                    `${FEATURE_LABELS[featureId]}: Proveedor principal`
                                                                )}
                                                            >
                                                                <SelectValue placeholder="Seleccioná un proveedor..." />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {options.map((option) => (
                                                                    <SelectItem
                                                                        key={option.value}
                                                                        value={option.value}
                                                                    >
                                                                        {option.label}
                                                                    </SelectItem>
                                                                ))}
                                                            </SelectContent>
                                                        </Select>
                                                        {fieldMessage(
                                                            `features.${featureId}.primaryProvider`
                                                        )}
                                                        {isProviderDisabled ? (
                                                            <p className="mt-1 flex items-center gap-1 text-muted-foreground text-xs">
                                                                <AlertCircleIcon className="h-3 w-3 shrink-0" />
                                                                El proveedor seleccionado está
                                                                deshabilitado. Habilitalo arriba o
                                                                elegí otro.
                                                            </p>
                                                        ) : isStub ? (
                                                            <p className="mt-1 flex items-center gap-1 text-muted-foreground text-xs">
                                                                <AlertCircleIcon className="h-3 w-3 shrink-0" />
                                                                Este feature usa el proveedor de
                                                                prueba. Elegí un proveedor real para
                                                                producción.
                                                            </p>
                                                        ) : null}
                                                    </div>
                                                );
                                            }}
                                        </form.Subscribe>
                                    )}
                                </form.Field>

                                {/* Model */}
                                <form.Subscribe
                                    selector={(state) => {
                                        // `features` is a Partial map, so both lookups are
                                        // optional at the type level. The form is seeded by
                                        // toFormValues() which fills every feature key from
                                        // DEFAULT_SETTINGS, so a value is always present at
                                        // runtime; fall back defensively so we never assert
                                        // non-null (defaults mirror DEFAULT_SETTINGS).
                                        const fc =
                                            state.values.features[featureId] ??
                                            DEFAULT_SETTINGS.features[featureId];
                                        return {
                                            provider: fc?.primaryProvider ?? 'stub',
                                            model: fc?.model ?? ''
                                        };
                                    }}
                                >
                                    {({ provider }) => {
                                        const models = filterRenderableModels(
                                            providerModels[provider] ?? []
                                        );

                                        if (models.length === 0) {
                                            return (
                                                <form.Field name={`features.${featureId}.model`}>
                                                    {(field) => (
                                                        <div>
                                                            <Label htmlFor={`model-${featureId}`}>
                                                                Modelo
                                                            </Label>
                                                            <Input
                                                                id={`model-${featureId}`}
                                                                {...control(
                                                                    `features.${featureId}.model`,
                                                                    `${FEATURE_LABELS[featureId]}: Modelo`
                                                                )}
                                                                value={field.state.value}
                                                                onChange={(e) => {
                                                                    markTouched(featureId, 'model');
                                                                    field.handleChange(
                                                                        e.target.value
                                                                    );
                                                                }}
                                                                onBlur={field.handleBlur}
                                                                placeholder="gpt-4o-mini"
                                                                className="mt-2"
                                                            />
                                                            {fieldMessage(
                                                                `features.${featureId}.model`
                                                            )}
                                                            <p className="mt-1 text-muted-foreground text-xs">
                                                                No hay modelos en credenciales para
                                                                este proveedor. Ingresá uno
                                                                manualmente.
                                                            </p>
                                                        </div>
                                                    )}
                                                </form.Field>
                                            );
                                        }

                                        return (
                                            <form.Field name={`features.${featureId}.model`}>
                                                {(field) => (
                                                    <div>
                                                        <Label>Modelo</Label>
                                                        <Select
                                                            value={field.state.value}
                                                            onValueChange={(val) => {
                                                                // See the provider select (HOS-3018).
                                                                if (!val) return;
                                                                markTouched(featureId, 'model');
                                                                field.handleChange(val);
                                                            }}
                                                        >
                                                            <SelectTrigger
                                                                className="mt-2"
                                                                {...control(
                                                                    `features.${featureId}.model`,
                                                                    `${FEATURE_LABELS[featureId]}: Modelo`
                                                                )}
                                                            >
                                                                <SelectValue placeholder="Seleccioná un modelo..." />
                                                            </SelectTrigger>
                                                            <SelectContent className="z-[1001]">
                                                                {buildModelOptions({
                                                                    models,
                                                                    currentValue:
                                                                        field.state.value ?? '',
                                                                    notListedSuffix: t(
                                                                        'admin-pages.ai.settings.notListed'
                                                                    )
                                                                }).map((option) => (
                                                                    <SelectItem
                                                                        key={option.value}
                                                                        value={option.value}
                                                                    >
                                                                        {option.label}
                                                                    </SelectItem>
                                                                ))}
                                                            </SelectContent>
                                                        </Select>
                                                        {fieldMessage(
                                                            `features.${featureId}.model`
                                                        )}
                                                        <p className="mt-1 text-muted-foreground text-xs">
                                                            Modelos habilitados en credenciales para
                                                            este proveedor.
                                                        </p>
                                                    </div>
                                                )}
                                            </form.Field>
                                        );
                                    }}
                                </form.Subscribe>
                            </div>

                            {/* Model parameters */}
                            <div className="grid gap-6 md:grid-cols-4">
                                <form.Field name={`features.${featureId}.params.temperature`}>
                                    {(field) => (
                                        <div>
                                            <Label htmlFor={`temp-${featureId}`}>Temperature</Label>
                                            <Input
                                                id={`temp-${featureId}`}
                                                {...control(
                                                    `features.${featureId}.params.temperature`,
                                                    `${FEATURE_LABELS[featureId]}: Temperature`
                                                )}
                                                type="number"
                                                min={0}
                                                max={2}
                                                step={0.1}
                                                value={field.state.value ?? ''}
                                                onChange={(e) =>
                                                    field.handleChange(
                                                        e.target.value === ''
                                                            ? CLEARED_PARAM
                                                            : Number(e.target.value)
                                                    )
                                                }
                                                onBlur={field.handleBlur}
                                                placeholder="0.7"
                                                className="mt-2"
                                            />
                                            {fieldMessage(
                                                `features.${featureId}.params.temperature`
                                            )}
                                        </div>
                                    )}
                                </form.Field>

                                <form.Field name={`features.${featureId}.params.maxTokens`}>
                                    {(field) => (
                                        <div>
                                            <Label htmlFor={`tokens-${featureId}`}>
                                                Max tokens
                                            </Label>
                                            <Input
                                                id={`tokens-${featureId}`}
                                                {...control(
                                                    `features.${featureId}.params.maxTokens`,
                                                    `${FEATURE_LABELS[featureId]}: Max tokens`
                                                )}
                                                type="number"
                                                min={1}
                                                value={field.state.value ?? ''}
                                                onChange={(e) =>
                                                    field.handleChange(
                                                        e.target.value === ''
                                                            ? CLEARED_PARAM
                                                            : Number(e.target.value)
                                                    )
                                                }
                                                onBlur={field.handleBlur}
                                                placeholder={
                                                    getMaxTokensHint({ featureId }).placeholder
                                                }
                                                className="mt-2"
                                            />
                                            {fieldMessage(`features.${featureId}.params.maxTokens`)}
                                            <p className="mt-1 text-muted-foreground text-xs">
                                                {getMaxTokensHint({ featureId }).helpText}
                                            </p>
                                        </div>
                                    )}
                                </form.Field>

                                <form.Field name={`features.${featureId}.params.topP`}>
                                    {(field) => (
                                        <div>
                                            <Label htmlFor={`topp-${featureId}`}>Top P</Label>
                                            <Input
                                                id={`topp-${featureId}`}
                                                {...control(
                                                    `features.${featureId}.params.topP`,
                                                    `${FEATURE_LABELS[featureId]}: Top P`
                                                )}
                                                type="number"
                                                min={0}
                                                max={1}
                                                step={0.1}
                                                value={field.state.value ?? ''}
                                                onChange={(e) =>
                                                    field.handleChange(
                                                        e.target.value === ''
                                                            ? CLEARED_PARAM
                                                            : Number(e.target.value)
                                                    )
                                                }
                                                onBlur={field.handleBlur}
                                                placeholder="1.0"
                                                className="mt-2"
                                            />
                                            {fieldMessage(`features.${featureId}.params.topP`)}
                                        </div>
                                    )}
                                </form.Field>

                                <form.Field name={`features.${featureId}.params.reasoningEffort`}>
                                    {(field) => (
                                        <div>
                                            <Label htmlFor={`reasoning-${featureId}`}>
                                                {t('admin-pages.ai.settings.reasoningEffortLabel')}
                                            </Label>
                                            <Select
                                                value={field.state.value ?? 'provider-default'}
                                                onValueChange={(value) => {
                                                    // See the provider select (HOS-3018).
                                                    if (!value) return;
                                                    markTouched(featureId, 'reasoningEffort');
                                                    field.handleChange(
                                                        value === 'provider-default'
                                                            ? CLEARED_PARAM
                                                            : (value as typeof field.state.value)
                                                    );
                                                }}
                                            >
                                                <SelectTrigger
                                                    id={`reasoning-${featureId}`}
                                                    {...control(
                                                        `features.${featureId}.params.reasoningEffort`,
                                                        `${FEATURE_LABELS[featureId]}: ${t('admin-pages.ai.settings.reasoningEffortLabel')}`
                                                    )}
                                                    className="mt-2"
                                                >
                                                    <SelectValue
                                                        placeholder={t(
                                                            'admin-pages.ai.settings.providerDefault'
                                                        )}
                                                    />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="provider-default">
                                                        {t(
                                                            'admin-pages.ai.settings.providerDefault'
                                                        )}
                                                    </SelectItem>
                                                    {[
                                                        'none',
                                                        'minimal',
                                                        'low',
                                                        'medium',
                                                        'high',
                                                        'xhigh',
                                                        'max'
                                                    ].map((effort) => (
                                                        <SelectItem
                                                            key={effort}
                                                            value={effort}
                                                        >
                                                            {effort}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            {fieldMessage(
                                                `features.${featureId}.params.reasoningEffort`
                                            )}
                                        </div>
                                    )}
                                </form.Field>
                            </div>
                        </CardContent>
                    </Card>
                ))}

                <SubmitNotice {...noticeProps} />

                {/* ── Footer Actions ────────────────────────────────────────── */}
                <div className="flex justify-end gap-4 border-t pt-6">
                    <form.Subscribe selector={(state) => state.isDirty}>
                        {(isDirty) => (
                            <>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => {
                                        touchedRef.current.clear();
                                        clearNotice();
                                        form.reset(baselineRef.current);
                                    }}
                                    disabled={!isDirty || saving}
                                >
                                    Descartar cambios
                                </Button>
                                <Button
                                    type="submit"
                                    disabled={!isDirty || saving}
                                >
                                    {saving && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
                                    <SaveIcon className="mr-2 h-4 w-4" />
                                    Guardar configuración
                                </Button>
                            </>
                        )}
                    </form.Subscribe>
                </div>
            </form>
        </SidebarPageLayout>
    );
}
