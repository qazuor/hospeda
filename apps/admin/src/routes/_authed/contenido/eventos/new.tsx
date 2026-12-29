import { EventAdminCreateBodySchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { EntityCreateConfig } from '@/components/entity-pages';
import { EntityCreatePageBase } from '@/components/entity-pages';
import { createEventConsolidatedConfig } from '@/features/events/config';
import { useCreateEventMutation } from '@/features/events/hooks/useEventQuery';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/contenido/eventos/new')({
    component: EventCreatePage,
    errorComponent: createErrorComponent('Event'),
    pendingComponent: createPendingComponent()
});

function EventCreatePage() {
    const navigate = useNavigate();
    const { t } = useTranslations();
    const createMutation = useCreateEventMutation();

    const entityName = t('admin-entities.entities.event.singular');
    const entityNamePlural = t('admin-entities.entities.event.plural');

    const createConfig: EntityCreateConfig = {
        entityType: 'event',
        title: t('admin-entities.list.new').replace('{entity}', entityName),
        description: t('admin-entities.entities.event.description'),
        entityName,
        entityNamePlural,
        basePath: '/contenido/eventos',
        submitLabel: `${t('admin-entities.form.title.create').replace('{entity}', entityName)}`,
        savingLabel: t('admin-entities.messages.saving'),
        // SPEC-117 D-TOAST.1 — title ≠ body.
        successToastTitle: 'Evento creado',
        successToastMessage: 'El evento se creó exitosamente',
        errorToastTitle: 'Error al crear el evento',
        errorMessage: 'No pudimos crear el evento. Probá de nuevo.'
    };

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.EVENT_CREATE]}>
            <EntityCreatePageBase
                config={createConfig}
                // The API's create body, not the domain schema: `authorId` is
                // the authenticated actor and no screen collects it (HOS-998).
                // Validating against the domain schema here blocked the form
                // client-side on a field that could never be filled.
                zodSchema={EventAdminCreateBodySchema}
                createConsolidatedConfig={() => createEventConsolidatedConfig(t)}
                configDeps={[t]}
                createMutation={createMutation}
                onNavigate={(path) => navigate({ to: path })}
            />
        </RoutePermissionGuard>
    );
}
