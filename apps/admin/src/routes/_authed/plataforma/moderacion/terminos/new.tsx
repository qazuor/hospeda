import { createContentModerationTermSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { EntityCreateConfig } from '@/components/entity-pages';
import { EntityCreatePageBase } from '@/components/entity-pages';
import { useCreateModerationTerm } from '@/features/content-moderation/hooks/useModerationTermQuery';
import { createModerationTermFormConfig } from '@/features/content-moderation/moderation-term-form.config';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/plataforma/moderacion/terminos/new')({
    component: ModerationTermCreatePage,
    errorComponent: createErrorComponent('ModerationTerm'),
    pendingComponent: createPendingComponent()
});

function ModerationTermCreatePage() {
    const navigate = useNavigate();
    const createMutation = useCreateModerationTerm();
    const { t } = useTranslations();

    const entityName = t('content-moderation.terms.singular');
    const entityNamePlural = t('content-moderation.terms.plural');

    const createConfig: EntityCreateConfig = {
        entityType: 'contentModerationTerm',
        title: t('content-moderation.terms.create'),
        description: t('content-moderation.terms.description'),
        entityName,
        entityNamePlural,
        basePath: '/plataforma/moderacion/terminos',
        submitLabel: t('content-moderation.terms.create'),
        savingLabel: t('admin-entities.messages.saving'),
        successToastTitle: t('content-moderation.terms.messages.created'),
        successToastMessage: t('content-moderation.terms.messages.created'),
        errorToastTitle: t('content-moderation.terms.messages.createError'),
        errorMessage: t('content-moderation.terms.messages.createError')
    };

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.MODERATION_TERM_CREATE]}>
            <EntityCreatePageBase
                config={createConfig}
                zodSchema={createContentModerationTermSchema}
                createConsolidatedConfig={() => createModerationTermFormConfig(t)}
                configDeps={[]}
                // biome-ignore lint/suspicious/noExplicitAny: EntityCreatePageBase expects loose mutation type
                createMutation={createMutation as any}
                onNavigate={(path) => navigate({ to: path })}
            />
        </RoutePermissionGuard>
    );
}
