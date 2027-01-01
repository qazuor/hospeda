import { useTranslations } from '@repo/i18n';
import { LoaderIcon } from '@repo/icons';
import type { PermissionEnum } from '@repo/schemas';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { ZodSchema } from 'zod';
import { EntityFormProvider, EntityFormSection, FormModeEnum } from '@/components/entity-form';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { omitEmptyContactBlocks } from '@/components/entity-form/utils/social-networks-payload.utils';
import { unflattenValues } from '@/components/entity-form/utils/unflatten-values.utils';
import { EntityPageHeader } from '@/components/entity-header/EntityPageHeader';
import { EntityErrorBoundary } from '@/components/error-boundaries';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { useToast } from '@/components/ui/ToastProvider';
import { Card, CardContent } from '@/components/ui-wrapped/Card';
import type { ConsolidatedSectionConfig } from '@/features/accommodations/types/consolidated-config.types';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import {
    getFriendlyErrorInfo,
    parseApiValidationErrors,
    readClientFieldErrors
} from '@/lib/errors';
import { reportError } from '@/lib/errors/error-reporter';
import { adminLogger } from '@/utils/logger';
import type { EntityCreateConfig } from './EntityCreateContent';
import { FormErrorSummary } from './FormErrorSummary';
import { focusFieldElement, scheduleAfterFrame } from './utils/go-to-field';
import { validateCreatePayload } from './utils/validate-create-payload';

/**
 * Props for EntityCreatePageBase.
 *
 * Intentionally compatible with `EntityCreateContentProps` so existing
 * routes can swap the import with no other changes.
 */
export interface EntityCreatePageBaseProps {
    readonly config: EntityCreateConfig;
    readonly createConsolidatedConfig: () => {
        sections: ConsolidatedSectionConfig[] | SectionConfig[];
        metadata?: Record<string, unknown>;
    };
    readonly createMutation: {
        mutateAsync: (values: Record<string, unknown>) => Promise<unknown>;
        isPending: boolean;
    };
    readonly onNavigate: (path: string) => void;
    readonly configDeps?: readonly unknown[];
    /** Optional wrapper around the form content (e.g., PlanLimitGate). */
    readonly formWrapper?: (children: React.ReactNode) => React.ReactNode;
    /** Schema of the API body. Checked against what is sent, after `toPayload`. */
    readonly zodSchema?: ZodSchema;
    /**
     * Shapes the nested form values into the request body. Any change the page
     * makes to the values goes here and not inside `createMutation`, so that
     * validation sees the body the API will get. May throw to refuse the save:
     * tag the error with `fieldErrors` (see `readClientFieldErrors`) to name the
     * fields in the summary.
     */
    readonly toPayload?: (values: Record<string, unknown>) => Record<string, unknown>;
    /**
     * Names the fields a refusal of the API is about, when its answer does not. The form shows each
     * text next to its field.
     */
    readonly readRefusedFields?: (error: unknown) => Record<string, string> | undefined;
    /**
     * Drops the values that are not allowed any more, because of another value or of something the
     * page learned. Runs on every render: it must return the same object when nothing changes.
     */
    readonly reconcileValues?: (values: Record<string, unknown>) => Record<string, unknown>;
    /** Tells the values after each change, for a page whose fields depend on them. */
    readonly onValuesChange?: (values: Readonly<Record<string, unknown>>) => void;
}

/**
 * EntityCreatePageBase — visual successor of `EntityCreateContent`, aligned
 * with the new view / edit shell (SPEC-154 Phase 5-B, spec §4.10).
 *
 * Differences vs. the legacy `EntityCreateContent`:
 * - Chrome uses the shared `EntityPageHeader` (sticky, mode='create',
 *   Cancel + Create buttons) instead of an inline Card header.
 * - Drops `FormSidebarLayout` + `SmartNavigation` + `SectionProgressNav`. The
 *   minimal-create flow has a single short form; multi-step navigation is
 *   not warranted.
 * - Drops the accordion wrapper. Each visible section renders flat inside a
 *   single `Card` so the user sees every required field at once.
 *
 * Behaviour that stays identical:
 * - Same input contract (`EntityCreateConfig`, consolidated config factory,
 *   mutation, navigate). Drop-in replacement.
 * - `afterCreateRedirectMode: 'edit'` routes to `${basePath}/${newId}/edit`
 *   on success; legacy default `'view'` routes to `${basePath}/${newId}`.
 * - API validation errors are parsed via `parseApiValidationErrors` and
 *   shown both as field errors and a toast.
 */
export function EntityCreatePageBase({
    config,
    createConsolidatedConfig,
    createMutation,
    onNavigate,
    configDeps = [],
    formWrapper,
    zodSchema,
    toPayload,
    readRefusedFields,
    reconcileValues,
    onValuesChange
}: EntityCreatePageBaseProps) {
    const { addToast } = useToast();
    const { t, tPlural } = useTranslations();
    const tAny = t as (key: string, params?: Record<string, unknown>) => string;

    const [errors, setErrors] = useState<Record<string, string>>({});
    const [isSaving, setIsSaving] = useState(false);
    const leavingAfterSave = useRef(false);
    const summaryRef = useRef<HTMLDivElement>(null);
    const focusSummary = useRef(false);

    useEffect(() => {
        if (focusSummary.current && Object.keys(errors).length > 0) {
            summaryRef.current?.focus();
            focusSummary.current = false;
        }
    }, [errors]);

    const { sections, entityConfig } = useMemo(() => {
        const consolidatedConfig = createConsolidatedConfig();
        const createSections = filterSectionsByMode(
            consolidatedConfig.sections as ConsolidatedSectionConfig[],
            'create'
        );

        return {
            sections: createSections,
            entityConfig: {
                id: `${config.entityType}-new`,
                entityType: config.entityType,
                title: config.title,
                description: config.description,
                entityName:
                    (consolidatedConfig.metadata?.entityName as string) || config.entityName,
                entityNamePlural:
                    (consolidatedConfig.metadata?.entityNamePlural as string) ||
                    config.entityNamePlural,
                sections: createSections,
                viewSections: [],
                editSections: createSections,
                routes: {
                    base: config.basePath,
                    view: `${config.basePath}/$id`,
                    edit: `${config.basePath}/$id/edit`,
                    sections: {},
                    editSections: {}
                },
                permissions: {
                    view: ['view'],
                    edit: ['edit'],
                    create: ['create'],
                    delete: ['delete']
                }
            }
        };
    }, [config, createConsolidatedConfig, ...configDeps]);

    const [initialValues] = useState<Record<string, unknown>>(() =>
        Object.fromEntries(
            sections.flatMap(({ fields }) =>
                fields.flatMap(({ id, defaultValue }) =>
                    defaultValue === undefined ? [] : [[id, defaultValue]]
                )
            )
        )
    );
    const [values, setValues] = useState(initialValues);
    const allowedValues = reconcileValues ? reconcileValues(values) : values;
    if (allowedValues !== values) setValues(allowedValues);
    useEffect(() => onValuesChange?.(values), [values, onValuesChange]);
    const isDirty = () =>
        !leavingAfterSave.current &&
        Object.entries(values).some(([id, value]) => {
            const initial = initialValues[id];
            // Clearing a previously blank input can emit an empty value rather than undefined.
            if (initial === undefined && (value === '' || value === null)) return false;
            if (initial === undefined && Array.isArray(value) && value.length === 0) return false;
            return JSON.stringify(value) !== JSON.stringify(initial);
        });

    const userPermissions = useUserPermissions();

    /** Handle field value changes and clear field errors. */
    const handleFieldChange = (fieldId: string, value: unknown) => {
        setValues((prev) => ({ ...prev, [fieldId]: value }));
        if (errors[fieldId]) {
            setErrors((prev) => {
                const newErrors = { ...prev };
                delete newErrors[fieldId];
                return newErrors;
            });
        }
    };

    const handleSave = async () => {
        setIsSaving(true);
        try {
            const nested = omitEmptyContactBlocks({ payload: unflattenValues(values) });
            const payload = toPayload ? toPayload(nested) : nested;
            let validationErrors: Record<string, string>;
            try {
                validationErrors = validateCreatePayload({
                    payload,
                    values,
                    sections,
                    schema: zodSchema,
                    t: tAny
                });
            } catch (error) {
                reportError({ error, context: { action: 'entity-create-validation' } });
                validationErrors = { _form: t('admin-common.validationError.internal') };
            }
            setErrors(validationErrors);
            if (Object.keys(validationErrors).length > 0) {
                focusSummary.current = true;
                return;
            }
            adminLogger.debug(`[${config.entityType}Create] Saving values`, payload);
            const result = await createMutation.mutateAsync(payload);

            addToast({
                title: config.successToastTitle,
                message: config.successToastMessage,
                variant: 'success'
            });

            const newId = (result as { id: string }).id;
            const redirectMode = config.afterCreateRedirectMode ?? 'view';
            const targetPath =
                redirectMode === 'edit'
                    ? `${config.basePath}/${newId}/edit`
                    : `${config.basePath}/${newId}`;
            leavingAfterSave.current = true;
            onNavigate(targetPath);
        } catch (error) {
            adminLogger.error(`Failed to create ${config.entityType}`, error);

            let toastMessage = config.errorMessage;
            const apiBody = (error as { body?: unknown }).body;
            const clientFieldErrors = readClientFieldErrors(error) ?? readRefusedFields?.(error);
            const fieldErrors =
                clientFieldErrors ?? parseApiValidationErrors({ error: apiBody, t: tAny });

            if (clientFieldErrors) {
                toastMessage = tPlural(
                    'error.form.validation-failed-fields',
                    Object.keys(clientFieldErrors).length
                );
            } else if (Object.keys(fieldErrors).length === 0) {
                // HOS-3904: never echo the technical message. The friendly
                // resolver translates the business reason / code first and
                // falls back to the spec's per-status Spanish text.
                toastMessage = getFriendlyErrorInfo(error).description;
            }

            if (Object.keys(fieldErrors).length > 0) {
                // HOS-3904 H7: the same rule as the client-validation branch —
                // the summary carries every rejected field after a failed
                // save, so it takes the focus when the errors land.
                focusSummary.current = true;
                setErrors(fieldErrors);
            }

            addToast({
                title: config.errorToastTitle,
                message: toastMessage,
                variant: 'error'
            });
        } finally {
            setIsSaving(false);
        }
    };

    const handleCancel = () => {
        onNavigate(config.basePath);
    };

    /**
     * "Ir a {campo}" handler of the error summary (HOS-3900). Every create
     * section renders flat (no accordion), so there is no section to open:
     * wait a frame, scroll the field into view and focus it.
     */
    const handleGoToField = (fieldId: string) => {
        scheduleAfterFrame(() => {
            focusFieldElement(fieldId);
        });
    };

    const renderSections = () =>
        sections.map((section: SectionConfig, index: number) => (
            <EntityFormSection
                key={section.id || `section-${index}`}
                config={section}
                values={values}
                errors={errors}
                onFieldChange={handleFieldChange}
                onFieldBlur={(fieldId) => {
                    adminLogger.log('Field blurred:', fieldId);
                }}
                disabled={isSaving}
                entityData={values}
                // TYPE-WORKAROUND: userPermissions typed as PermissionEnum[] upstream but EntityFormSection expects string[]; enums are structurally string-assignable.
                userPermissions={userPermissions as unknown as string[]}
            />
        ));

    const formContent = (
        <div className="space-y-4 p-6">
            <h1 className="sr-only">{config.title}</h1>

            <EntityErrorBoundary>
                <Suspense
                    fallback={
                        <div className="flex items-center justify-center p-8">
                            <LoaderIcon className="h-6 w-6 animate-spin text-primary" />
                        </div>
                    }
                >
                    <EntityFormProvider
                        config={entityConfig}
                        mode={FormModeEnum.CREATE}
                        initialValues={initialValues}
                        values={values}
                        userPermissions={userPermissions as PermissionEnum[]}
                        onSave={handleSave}
                        // Route programmatic provider writes (e.g. the AI
                        // post-generate panel's `setFieldValue`) back into the
                        // local `values` state so create-mode inputs populate.
                        // Normal typing already calls `handleFieldChange`
                        // directly from the section, so this does not double-fire.
                        onFieldChange={handleFieldChange}
                        zodSchema={zodSchema}
                    >
                        <UnsavedChangesGuard
                            isDirty={isDirty}
                            isSaving={() => isSaving || leavingAfterSave.current}
                        />
                        <EntityPageHeader
                            mode="create"
                            title={config.title}
                            subtitle={config.description}
                            createActions={{
                                onCancel: handleCancel,
                                onCreate: handleSave,
                                isCreating: isSaving
                            }}
                        />

                        <form
                            noValidate
                            onSubmit={(e) => {
                                e.preventDefault();
                                handleSave();
                            }}
                        >
                            <Card>
                                <CardContent className="space-y-6 py-6">
                                    {/* Every error reaches the user even when
                                        its field has no slot to render one
                                        (H-28). */}
                                    <FormErrorSummary
                                        summaryRef={summaryRef}
                                        errors={errors}
                                        sections={sections}
                                        onGoToField={handleGoToField}
                                    />
                                    {renderSections()}
                                </CardContent>
                            </Card>
                        </form>
                    </EntityFormProvider>
                </Suspense>
            </EntityErrorBoundary>
        </div>
    );

    return formWrapper ? formWrapper(formContent) : formContent;
}
