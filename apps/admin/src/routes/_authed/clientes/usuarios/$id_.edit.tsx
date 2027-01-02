import { PermissionEnum, UserUpdateInputSchema } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { DeleteRowButton } from '@/components/entity-list/DeleteRowButton';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { PageTabs, userTabs } from '@/components/layout/PageTabs';
import { InternalAccountCard } from '@/features/users/components/InternalAccountCard';
import { useUserHeaderProps } from '@/features/users/hooks/useUserHeaderProps';
import { useUserPage } from '@/features/users/hooks/useUserPage';
import { useDeleteUserMutation } from '@/features/users/hooks/useUserQuery';
import { userDisplayName } from '@/features/users/utils/user-display-name';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

/**
 * User Edit Route Configuration
 */
export const Route = createFileRoute('/_authed/clientes/usuarios/$id_/edit')({
    component: UserEditPage,
    loader: async ({ params }) => ({ userId: params.id }),
    errorComponent: createErrorComponent('User'),
    pendingComponent: createPendingComponent()
});

/**
 * User Edit Page Component
 */
function UserEditPage() {
    const { id } = Route.useParams();
    const navigate = useNavigate();
    const { t } = useTranslations();
    const entityData = useUserPage(id);

    const userEntity = entityData.entity as
        | { displayName?: string; email?: string; isInternalAccount?: boolean }
        | undefined;
    const displayName = userDisplayName({ user: userEntity, t });

    const headerProps = useUserHeaderProps({
        entity: entityData.entity as Record<string, unknown> | undefined,
        userId: id
    });

    const headerExtraActions = userEntity && (
        <DeleteRowButton
            entityId={id}
            entityName={displayName}
            entityLabel={t('admin-entities.entities.user.singular')}
            permission={PermissionEnum.USER_DELETE}
            useDeleteMutation={useDeleteUserMutation}
            variant="responsive"
            onDeleted={() => navigate({ to: '/clientes/usuarios' })}
        />
    );

    const headerTabs = (
        <PageTabs
            tabs={userTabs}
            basePath={`/clientes/usuarios/${id}`}
            className="!mb-0 !border-b-0"
        />
    );

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.MANAGE_USERS]}>
            <EntityPageBase
                entityType="user"
                entityId={id}
                initialMode="edit"
                entityData={entityData}
                headerTitle={displayName}
                zodSchema={UserUpdateInputSchema}
                headerMedia={headerProps.media}
                headerSubtitle={headerProps.subtitle}
                headerBadges={headerProps.badges}
                headerExtraActions={headerExtraActions}
                headerTabs={headerTabs}
            >
                <EntityEditContent entityType="user" />
                {userEntity && (
                    <InternalAccountCard
                        userId={id}
                        userName={displayName}
                        isInternalAccount={userEntity.isInternalAccount === true}
                    />
                )}
            </EntityPageBase>
        </RoutePermissionGuard>
    );
}
