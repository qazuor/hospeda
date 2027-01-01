import {
    AccommodationCreateInputSchema,
    type AccommodationFamily,
    AccommodationTypeEnum,
    PermissionEnum
} from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { EntityCreateConfig } from '@/components/entity-pages';
import { EntityCreatePageBase } from '@/components/entity-pages';
import { createAccommodationMinimalCreateConfig } from '@/features/accommodations/config/accommodation-minimal-create.config';
import { useCreateAccommodationMutation } from '@/features/accommodations/hooks/useAccommodationQuery';
import { useFamilyAvailability } from '@/features/accommodations/hooks/useFamilyAvailability';
import {
    readFormFamily,
    reconcileFamilyValues,
    toFamilyPayload
} from '@/features/accommodations/utils/create-family';
import { useTranslations } from '@/hooks/use-translations';
import { readApiRefusal, translateAdminApiError } from '@/lib/errors';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { useAccommodationTypeOptions } from '@/lib/utils/enum-to-options.utils';

export const Route = createFileRoute('/_authed/catalogo/alojamientos/new')({
    component: AccommodationCreatePage,
    errorComponent: createErrorComponent('Accommodation'),
    pendingComponent: createPendingComponent()
});

function AccommodationCreatePage() {
    const navigate = useNavigate();
    const { t } = useTranslations();
    const createMutation = useCreateAccommodationMutation();
    const accommodationTypeOptions = useAccommodationTypeOptions(AccommodationTypeEnum);
    // What the rest of the form depends on (HOS-55).
    const [ownerId, setOwnerId] = useState<string>();
    const [family, setFamily] = useState<AccommodationFamily>('SINGLE');
    const { availability, askAgain } = useFamilyAvailability({ ownerId });

    const followValues = useCallback((values: Readonly<Record<string, unknown>>) => {
        setOwnerId(
            typeof values.ownerId === 'string' && values.ownerId ? values.ownerId : undefined
        );
        setFamily(readFormFamily(values));
    }, []);

    /** Creates the listing. What the API refuses about a field is told next to that field. */
    async function create(values: Record<string, unknown>): Promise<unknown> {
        if (readFormFamily(values) !== 'SINGLE' && !values.unitNoun) {
            const unitNoun = t('admin-pages.accommodations.family.nounRequired');
            throw Object.assign(new Error('unitNoun'), { fieldErrors: { unitNoun } });
        }
        try {
            return await createMutation.mutateAsync(values);
        } catch (error) {
            const code = readApiRefusal(error)?.code;
            const fieldErrors =
                code === 'FAMILY_NOT_AVAILABLE'
                    ? { family: t('admin-pages.accommodations.family.notAvailable') }
                    : code === 'TYPE_NOT_ALLOWED_FOR_FAMILY'
                      ? { type: translateAdminApiError({ error: { code }, t }) }
                      : null;
            if (!fieldErrors) throw error;
            // The function changed for this owner since it was asked.
            askAgain();
            throw Object.assign(new Error(code), { fieldErrors });
        }
    }

    const entityName = t('admin-entities.entities.accommodation.singular');
    const entityNamePlural = t('admin-entities.entities.accommodation.plural');

    const createConfig: EntityCreateConfig = {
        entityType: 'accommodation',
        title: t('admin-entities.list.new').replace('{entity}', entityName),
        description: t('admin-entities.entities.accommodation.description'),
        entityName,
        entityNamePlural,
        basePath: '/catalogo/alojamientos',
        submitLabel: t('admin-entities.form.title.create').replace('{entity}', entityName),
        savingLabel: t('admin-entities.messages.saving'),
        // SPEC-117 D-TOAST.1 — title ≠ body.
        successToastTitle: 'Alojamiento creado',
        successToastMessage: 'El alojamiento se creó exitosamente',
        errorToastTitle: 'Error al crear el alojamiento',
        errorMessage: 'No pudimos crear el alojamiento. Probá de nuevo.',
        // Spec §4.10: create mínimo → edit. The accordion + quality score
        // on /edit guide the host through completing the listing.
        afterCreateRedirectMode: 'edit'
    };

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.ACCOMMODATION_CREATE]}>
            <EntityCreatePageBase
                config={createConfig}
                // Same schema the admin create route validates
                // (`requestBody` in apps/api/src/routes/accommodation/admin/create.ts):
                // what the client accepts is what the API accepts, so a
                // missing or short description fails here and never travels.
                zodSchema={AccommodationCreateInputSchema}
                createConsolidatedConfig={() =>
                    createAccommodationMinimalCreateConfig(t, accommodationTypeOptions, {
                        includeOwner: true,
                        family,
                        availability
                    })
                }
                createMutation={{ mutateAsync: create, isPending: createMutation.isPending }}
                toPayload={toFamilyPayload}
                reconcileValues={(values) =>
                    reconcileFamilyValues({
                        values,
                        availableOwnerId: availability === 'available' ? (ownerId ?? null) : null
                    })
                }
                onValuesChange={followValues}
                onNavigate={(path) => navigate({ to: path })}
                configDeps={[t, accommodationTypeOptions, family, availability]}
            />
        </RoutePermissionGuard>
    );
}
