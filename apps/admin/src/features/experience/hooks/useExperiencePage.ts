/**
 * @file useExperiencePage.ts
 * Page-orchestrator hook for the experience view and edit pages (SPEC-240 T-028).
 *
 * Centralises data loading, mode switching, and navigation so route components
 * stay thin.  Mirrors the `useVenuePage` pattern adapted for the
 * experience entity's consolidated config.
 */

import { PermissionEnum } from '@repo/schemas';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { createExperienceConsolidatedConfig } from '../config/experience-consolidated.config';
import { withAdditionalDestinationIds } from '../config/experience-initial-values';
import { useExperienceQuery, useUpdateExperienceMutation } from './useExperienceQuery';

/**
 * Centralised hook for the experience view/edit pages.
 *
 * Provides:
 *   - `entity` / `isLoading` / `error` from the detail query
 *   - `mode` toggle (view ↔ edit)
 *   - `sections` filtered for the current mode
 *   - `userPermissions` / `canView` / `canEdit`
 *   - `updateMutation` for the edit form
 *   - Navigation helpers (`goToList`, `goToView`, `goToEdit`)
 *
 * @param entityId - UUID of the experience listing being displayed
 * @returns Page state and helpers for view/edit routes
 */
export const useExperiencePage = (entityId: string) => {
    const navigate = useNavigate();
    const { t } = useTranslations();

    const [mode, setMode] = useState<'view' | 'edit'>('view');
    const [activeSection, setActiveSection] = useState<string>();

    const query = useExperienceQuery(entityId);
    const updateMutationResult = useUpdateExperienceMutation();

    // HOS-2640: the read API returns `additionalDestinations[{ id, ... }]`, but the
    // form field is keyed `additionalDestinationIds`. Seed it so the form opens filled.
    const entity = useMemo(
        () => withAdditionalDestinationIds({ entity: query.data }),
        [query.data]
    );

    const entityConfig = useMemo(() => {
        const consolidatedConfig = createExperienceConsolidatedConfig(t);
        const viewSections = filterSectionsByMode(consolidatedConfig.sections, 'view');
        const editSections = filterSectionsByMode(consolidatedConfig.sections, 'edit');
        return { viewSections, editSections, metadata: consolidatedConfig.metadata };
    }, [t]);

    const permissions = useMemo(
        () => ({
            // HOS-1077 dual-read: these arrays are evaluated with `.some(...)`,
            // so naming both families IS the dual-read — no new mechanism.
            // Release 2 drops the LISTING_* entries.
            view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
            edit: [PermissionEnum.EXPERIENCE_EDIT_ALL],
            create: [PermissionEnum.EXPERIENCE_CREATE],
            delete: [PermissionEnum.EXPERIENCE_DELETE]
        }),
        []
    );

    const userPermissions = useUserPermissions();

    const canView = useMemo(
        () => permissions.view.some((p) => userPermissions.includes(p)),
        [permissions, userPermissions]
    );

    const canEdit = useMemo(
        () => permissions.edit.some((p) => userPermissions.includes(p)),
        [permissions, userPermissions]
    );

    const switchToView = () => setMode('view');
    const switchToEdit = () => setMode('edit');

    const goToList = () => navigate({ to: ADMIN_ROUTES.experiences.list });
    const goToView = () =>
        navigate({ to: ADMIN_ROUTES.experiences.detail, params: { id: entityId } });
    const goToEdit = () =>
        navigate({ to: ADMIN_ROUTES.experiences.edit as never, params: { id: entityId } as never });

    const getSections = (): SectionConfig[] =>
        mode === 'view' ? entityConfig.viewSections : entityConfig.editSections;

    return {
        mode,
        setMode,
        switchToView,
        switchToEdit,
        activeSection,
        setActiveSection,

        entity,
        isLoading: query.isLoading,
        error: query.error,

        entityConfig,
        sections: getSections(),

        userPermissions,
        canView,
        canEdit,

        updateMutation: {
            // EntityPageBase.handleSave calls mutateAsync with the FLAT form
            // payload (the field values), but the listing factory's useUpdate()
            // mutationFn expects `{ id, data }`. Bind the entity id here and wrap
            // the payload — mirrors the host-trade `useUpdate*(id)` pattern.
            // (Calling it directly silently no-ops: id/data come through
            // undefined, the PATCH never fires, and the save looks dead.)
            mutateAsync: (values: Record<string, unknown>) =>
                updateMutationResult.mutateAsync({
                    id: entityId,
                    data: values as Parameters<typeof updateMutationResult.mutateAsync>[0]['data']
                }),
            isLoading: updateMutationResult.isPending
        },

        entityType: 'experience',
        entityId,

        goToList,
        goToView,
        goToEdit
    };
};
