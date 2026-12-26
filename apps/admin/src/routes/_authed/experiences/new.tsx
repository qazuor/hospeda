/**
 * Experience create page — allows admins to create a new experience listing.
 *
 * Uses `EntityCreatePageBase` with the experience consolidated config.
 * Requires an owner (existing users only), picked in the identity section.
 * Gate-protected by EXPERIENCE_CREATE.
 *
 * Mirrors the venue create page pattern (SPEC-240 T-028).
 */

import { ExperienceAdminCreateInputSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { EntityCreateConfig } from '@/components/entity-pages';
import { EntityCreatePageBase } from '@/components/entity-pages';
import {
    createExperienceConsolidatedConfig,
    useCreateExperienceMutation
} from '@/features/experience';
import { toExperienceCreatePayload } from '@/features/experience/utils/to-experience-create-payload';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/experiences/new')({
    component: ExperienceCreatePage,
    errorComponent: createErrorComponent('Experience'),
    pendingComponent: createPendingComponent()
});

/**
 * Create page for a new experience listing.
 *
 * The create form includes all listing identity fields, experience-specific
 * fields (type, priceUnit, priceFrom, isPriceOnRequest), and operational fields.
 * The owner is required and is assigned on creation via the ownerId field in the
 * identity section (backed by OwnerSelect in the consolidated config).
 */
function ExperienceCreatePage() {
    const navigate = useNavigate();
    const { t } = useTranslations();

    // TYPE-WORKAROUND: EntityCreatePageBase expects a generic mutation shape;
    // useCreateExperienceMutation returns a strongly-typed variant that is
    // structurally compatible at runtime (brand-only mismatch, safe at the call site).
    const createMutation = useCreateExperienceMutation() as unknown as {
        mutateAsync: (values: Record<string, unknown>) => Promise<unknown>;
        isPending: boolean;
    };

    const entityName = t('admin-entities.entities.experience.singular');
    const entityNamePlural = t('admin-entities.entities.experience.plural');

    const createConfig: EntityCreateConfig = {
        entityType: 'experience',
        title: t('admin-entities.experience.create.title'),
        description: t('admin-entities.entities.experience.description'),
        entityName,
        entityNamePlural,
        basePath: '/experiences',
        submitLabel: t('admin-entities.form.title.create').replace('{entity}', entityName),
        savingLabel: t('admin-entities.messages.saving'),
        successToastTitle: t('admin-entities.experience.create.successTitle'),
        successToastMessage: t('admin-entities.experience.create.successMessage'),
        errorToastTitle: t('admin-entities.experience.create.errorTitle'),
        errorMessage: t('admin-entities.experience.create.errorMessage')
    };

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.EXPERIENCE_CREATE]}>
            <EntityCreatePageBase
                config={createConfig}
                zodSchema={ExperienceAdminCreateInputSchema}
                createConsolidatedConfig={() => createExperienceConsolidatedConfig(t)}
                configDeps={[t]}
                createMutation={{
                    isPending: createMutation.isPending,
                    mutateAsync: (values) =>
                        createMutation.mutateAsync(toExperienceCreatePayload({ values }).payload)
                }}
                onNavigate={(path) => navigate({ to: path })}
            />
        </RoutePermissionGuard>
    );
}
