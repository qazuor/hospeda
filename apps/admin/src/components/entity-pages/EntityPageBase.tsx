import { LoaderIcon } from '@repo/icons';
import type { PermissionEnum } from '@repo/schemas';
import React, { type ReactNode, Suspense } from 'react';
import type { ZodSchema } from 'zod';
import { EntityFormProvider, FormModeEnum } from '@/components/entity-form';
import { useEntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { NoChangesToSaveError } from '@/components/entity-form/utils/changed-fields.utils';
import { getFieldValueIds } from '@/components/entity-form/utils/field-value-ids.utils';
import { prepareFormValues } from '@/components/entity-form/utils/unflatten-values.utils';
import {
    EntityPageHeader,
    type EntityPageHeaderMedia
} from '@/components/entity-header/EntityPageHeader';
import { buildEntityUpdatePayload } from '@/components/entity-pages/utils/build-update-payload';
import { EntityErrorBoundary } from '@/components/error-boundaries';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { useTranslations } from '@/hooks/use-translations';
import { ApiError } from '@/lib/errors';
import { adminLogger } from '@/utils/logger';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Props for EntityPageBase component
 */
export interface EntityPageBaseProps<T = Record<string, unknown>> {
    /** Entity type (e.g., 'accommodation') */
    entityType: string;
    /** Entity ID */
    entityId: string;
    /** Initial mode */
    initialMode?: 'view' | 'edit';
    /** Children to render */
    children: ReactNode;
    /** Additional CSS classes */
    className?: string;
    /** Optional Zod schema for form validation */
    zodSchema?: ZodSchema;
    /**
     * Optional media (thumbnail/avatar) for the EntityPageHeader.
     * When omitted, the header renders without a media slot.
     */
    headerMedia?: EntityPageHeaderMedia;
    /**
     * Title to use instead of the one derived from the entity, for a screen that knows better
     * what to call it (a person without a name is called by their email).
     */
    headerTitle?: string;
    /**
     * Optional subtitle for the EntityPageHeader (e.g. "Hotel · Gualeguaychú").
     * When omitted, no subtitle is shown.
     */
    headerSubtitle?: string;
    /**
     * Optional status badges for the EntityPageHeader.
     * Pass pre-rendered React nodes (Badge components).
     */
    headerBadges?: ReactNode;
    /**
     * Slot for the quality score widget.
     * Pass `null` for entities without a score (users, catalogs).
     *
     * Accepts either a static `ReactNode` or a render function that receives
     * the current header reduced state so the widget can swap to its compact
     * variant when the header shrinks on scroll. The flag is provided by the
     * EntityPageHeader's scroll-shrink hook downstream.
     */
    qualityScore?: ReactNode | ((options: { readonly isReduced: boolean }) => ReactNode);
    /**
     * Extra header actions (e.g. delete). Rendered to the left of
     * the mode-specific action set, with a divider between them.
     *
     * Forwarded as-is to `EntityPageHeader.extraActions`.
     */
    headerExtraActions?: ReactNode;
    /**
     * Tab navigation rendered as a sticky strip below the main header row.
     * Stays visible while the header is in reduced (scrolled) state.
     *
     * Forwarded as-is to `EntityPageHeader.tabs`. Pass a `<PageTabs>` element.
     */
    headerTabs?: ReactNode;
    /**
     * Optional extra data to merge into the save payload before the mutation call.
     * Use for write-only fields that live outside the form schema
     * (e.g. client-side audit metadata like `aiAssistedFields`).
     *
     * Accepts either a static object or a lazy-evaluated function.
     * Use a function when the values come from a mutable ref that changes
     * between render and save time.
     */
    extraSavePayload?: Record<string, unknown> | (() => Record<string, unknown>);
    /**
     * Optional callback invoked after a successful save (before navigating away).
     * Use for cleanup such as clearing client-side refs.
     */
    onSaveSuccess?: () => void;
    /** Entity data and configuration from the hook */
    entityData: {
        mode: 'view' | 'edit';
        setMode: (mode: 'view' | 'edit') => void;
        switchToView: () => void;
        switchToEdit: () => void;
        entity: T | undefined;
        isLoading: boolean;
        error: Error | null;
        entityConfig: {
            viewSections: Array<(() => SectionConfig) | SectionConfig>;
            editSections: Array<(() => SectionConfig) | SectionConfig>;
            metadata?: Record<string, unknown>;
        };
        userPermissions: PermissionEnum[];
        canView: boolean;
        canEdit: boolean;
        goToList: () => void;
        goToView: () => void;
        goToEdit: () => void;
        updateMutation: {
            mutateAsync: (values: Record<string, unknown>) => Promise<unknown>;
            isLoading: boolean;
        };
    };
}

// ---------------------------------------------------------------------------
// EntityPageBase
// ---------------------------------------------------------------------------

/**
 * Base component for entity pages (view and edit).
 *
 * Handles common logic: permissions, configuration, state, errors and form
 * provider. Renders an EntityPageHeader (sticky, with mode-specific actions)
 * and wraps children in an EntityFormProvider.
 *
 * The old Card/CardHeader layout is replaced by EntityPageHeader.
 * SmartNavigation / PageTabs / SectionProgressNav are no longer rendered here —
 * EntityViewContent and EntityEditContent use a SectionAccordion instead.
 */
export const EntityPageBase = <T = Record<string, unknown>>({
    entityType,
    entityId,
    initialMode = 'view',
    children,
    className,
    zodSchema,
    headerMedia,
    headerTitle,
    headerSubtitle,
    headerBadges,
    qualityScore = null,
    headerExtraActions,
    headerTabs,
    extraSavePayload,
    onSaveSuccess,
    entityData
}: EntityPageBaseProps<T>) => {
    const { t } = useTranslations();

    const {
        mode,
        setMode,
        entity,
        isLoading,
        error,
        entityConfig,
        userPermissions,
        canView,
        canEdit,
        goToView,
        goToEdit,
        updateMutation
    } = entityData;

    // Set initial mode once
    React.useEffect(() => {
        setMode(initialMode);
    }, [initialMode, setMode]);

    // ------------------------------------------------------------------
    // Prepare initial form values
    // ------------------------------------------------------------------
    const preparedValues = React.useMemo(() => {
        if (!entity) return {};
        const entityRecord = entity as Record<string, unknown>;

        const editSections = entityConfig.editSections.map((section) =>
            typeof section === 'function' ? section() : section
        );
        const allFieldIds = editSections
            .flatMap((section) => section.fields || [])
            .map((field) => field.id);

        return prepareFormValues(entityRecord, allFieldIds);
    }, [entity, entityConfig.editSections]);

    // ------------------------------------------------------------------
    // Save handler
    // ------------------------------------------------------------------
    const savedValues = React.useRef<Record<string, unknown> | null>(null);
    // Only what changed travels (HOS-1493); see buildEntityUpdatePayload.
    const buildPayload = React.useCallback(
        (values: Record<string, unknown>) => {
            const allFields = entityConfig.editSections.flatMap((section) => {
                const sectionConfig = typeof section === 'function' ? section() : section;
                return sectionConfig.fields;
            });
            return buildEntityUpdatePayload({
                fieldIds: allFields.flatMap((field) => getFieldValueIds({ field }).ids),
                values,
                initialValues: preparedValues,
                nullWhenClearedFieldIds: allFields
                    .filter((field) => field.sendNullWhenCleared)
                    .map((field) => field.id)
            }).payload;
        },
        [entityConfig.editSections, preparedValues]
    );
    const handleSave = React.useCallback(
        async (values: Record<string, unknown>) => {
            adminLogger.debug('[EntityPageBase] All form values', values);

            const payload = buildPayload(values);

            if (payload === null) {
                // Nothing to write: no request. The edit surface says so.
                throw new NoChangesToSaveError();
            }

            // Merge optional extra save payload (e.g. aiAssistedFields audit metadata).
            // Supports both static objects and lazy-evaluated functions for ref-based data.
            const extraData =
                typeof extraSavePayload === 'function' ? extraSavePayload() : extraSavePayload;
            if (extraData) {
                Object.assign(payload, extraData);
            }

            adminLogger.debug('[EntityPageBase] Filtered values for API', payload);

            await updateMutation.mutateAsync(payload);
            savedValues.current = values;
            onSaveSuccess?.();
            goToView();
        },
        [updateMutation, goToView, extraSavePayload, onSaveSuccess, buildPayload]
    );

    // ------------------------------------------------------------------
    // Loading / error / not-found states
    // ------------------------------------------------------------------
    if (isLoading) {
        return (
            <div className="flex min-h-[400px] items-center justify-center">
                <h1 className="sr-only">{t('admin-common.states.loading')}</h1>
                <div className="text-center">
                    <LoaderIcon className="mx-auto h-8 w-8 animate-spin text-primary" />
                    <p className="mt-2 text-muted-foreground text-sm">
                        {t('admin-common.states.loading')}
                    </p>
                </div>
            </div>
        );
    }

    if (error) throw error;
    if (!entity) throw new ApiError(t('admin-common.errors.recordNotFound'), { status: 404 });
    if (!canView) {
        throw new ApiError(t('admin-common.toastErrors.status.forbidden'), { status: 403 });
    }

    // ------------------------------------------------------------------
    // Derive entity name for display
    // ------------------------------------------------------------------
    const entityRecord = entity as Record<string, unknown>;
    const entityName =
        headerTitle ||
        (entityRecord?.name as string) ||
        (entityRecord?.placeName as string) ||
        (entityRecord?.title as string) ||
        (entityRecord?.displayName as string) ||
        (entityConfig.metadata?.entityName as string) ||
        entityType;

    // ------------------------------------------------------------------
    // Build complete entity config
    // ------------------------------------------------------------------
    const currentSections =
        mode === 'view'
            ? entityConfig.viewSections.map((s) => (typeof s === 'function' ? s() : s))
            : entityConfig.editSections.map((s) => (typeof s === 'function' ? s() : s));

    const completeEntityConfig = {
        id: `${entityType}-${entityId}`,
        entityType,
        title: (entityConfig.metadata?.title as string) || entityName,
        description:
            (entityConfig.metadata?.description as string) ||
            t('admin-common.entityPage.viewDescription').replace('{entity}', entityType),
        entityName: (entityConfig.metadata?.entityName as string) || entityType,
        entityNamePlural: (entityConfig.metadata?.entityNamePlural as string) || `${entityType}s`,
        sections: currentSections,
        viewSections: entityConfig.viewSections.map((s) => (typeof s === 'function' ? s() : s)),
        editSections: entityConfig.editSections.map((s) => (typeof s === 'function' ? s() : s)),
        routes: {
            base: `/${entityType}s`,
            view: `/${entityType}s/$id`,
            edit: `/${entityType}s/$id/edit`,
            sections: {},
            editSections: {}
        },
        permissions: {
            view: ['view'],
            edit: ['edit'],
            create: ['create'],
            delete: ['delete']
        }
    };

    // ------------------------------------------------------------------
    // Header title text (for EntityPageHeader and sr-only h1)
    // ------------------------------------------------------------------
    const pageTitleText =
        mode === 'view'
            ? entityName
            : t('admin-common.entityPage.editTitle').replace('{entity}', entityName);

    return (
        <div className={`space-y-4 p-6 ${className ?? ''}`}>
            {/* Accessible sr-only h1 — always present, even during loading */}
            <h1 className="sr-only">{pageTitleText}</h1>

            {/* ---- Form provider wraps header + children so widgets inside the
                  header (notably QualityScore) can subscribe to live form state
                  via useEntityFormContext. ---- */}
            <EntityErrorBoundary>
                <Suspense
                    fallback={
                        <div className="flex items-center justify-center p-8">
                            <LoaderIcon className="h-6 w-6 animate-spin text-primary" />
                        </div>
                    }
                >
                    <EntityFormProvider
                        config={completeEntityConfig}
                        mode={mode === 'view' ? FormModeEnum.VIEW : FormModeEnum.EDIT}
                        initialValues={preparedValues}
                        userPermissions={userPermissions}
                        onSave={handleSave}
                        zodSchema={zodSchema}
                    >
                        {/* ---- Sticky hybrid header ---- */}
                        <EntityFormPageHeader
                            savedValues={savedValues}
                            hasChangesToSave={(values) => buildPayload(values) !== null}
                            mode={mode}
                            title={pageTitleText}
                            subtitle={headerSubtitle}
                            badges={headerBadges}
                            media={headerMedia}
                            qualityScore={qualityScore}
                            extraActions={headerExtraActions}
                            tabs={headerTabs}
                            viewActions={
                                mode === 'view'
                                    ? {
                                          onBack: () => window.history.back(),
                                          onEdit: canEdit ? goToEdit : undefined
                                      }
                                    : undefined
                            }
                            editActions={
                                mode === 'edit'
                                    ? {
                                          onCancel: goToView,
                                          isSaving: updateMutation.isLoading
                                      }
                                    : undefined
                            }
                        />

                        {children}
                    </EntityFormProvider>
                </Suspense>
            </EntityErrorBoundary>
        </div>
    );
};

/** Connect the header and route guard to the same live edit form. */
function EntityFormPageHeader({
    savedValues,
    hasChangesToSave,
    ...header
}: React.ComponentProps<typeof EntityPageHeader> & {
    readonly savedValues: React.RefObject<Record<string, unknown> | null>;
    readonly hasChangesToSave: (values: Record<string, unknown>) => boolean;
}) {
    const { hasUnsavedChanges, isSaving, values } = useEntityFormContext();
    if (header.mode !== 'edit' || !header.editActions) return <EntityPageHeader {...header} />;

    // A field edited and put back by hand is still flagged by the provider.
    const isDirty = () => hasUnsavedChanges() && hasChangesToSave(values);

    return (
        <>
            <UnsavedChangesGuard
                isDirty={isDirty}
                // The mutation can resolve before React publishes the saving state.
                isSaving={() => isSaving || savedValues.current === values}
            />
            <EntityPageHeader
                {...header}
                editActions={{
                    ...header.editActions,
                    isDirty: isDirty(),
                    isSaving: isSaving || header.editActions.isSaving
                }}
            />
        </>
    );
}
