/**
 * User Detail Page Route
 *
 * Displays user profile information with sub-navigation (Perfil / Permisos /
 * Actividad) wired into the sticky entity header.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { DeleteRowButton } from '@/components/entity-list/DeleteRowButton';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { EntityViewContent } from '@/components/entity-pages/EntityViewContent';
import { PageTabs, userTabs } from '@/components/layout/PageTabs';
import { AccountCloseOnRequestCard } from '@/features/users/components/AccountCloseOnRequestCard';
import { BanUserDialog } from '@/features/users/components/BanUserDialog';
import { UnbanUserDialog } from '@/features/users/components/UnbanUserDialog';
import { UserAccommodationsCard } from '@/features/users/components/UserAccommodationsCard';
import { UserPublicationsCard } from '@/features/users/components/UserPublicationsCard';
import { UserRelatedLinksCard } from '@/features/users/components/UserRelatedLinksCard';
import { UserTrialSummaryCard } from '@/features/users/components/UserTrialSummaryCard';
import { useUserHeaderProps } from '@/features/users/hooks/useUserHeaderProps';
import { useUserPage } from '@/features/users/hooks/useUserPage';
import { useDeleteUserMutation } from '@/features/users/hooks/useUserQuery';
import { isUserBanned } from '@/features/users/utils/ban-expiry';
import { userDisplayName } from '@/features/users/utils/user-display-name';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/clientes/usuarios/$id')({
    component: UserViewPage,
    loader: async ({ params }) => ({ userId: params.id }),
    errorComponent: createErrorComponent('User'),
    pendingComponent: createPendingComponent()
});

function UserViewPage() {
    const { id } = Route.useParams();
    const navigate = useNavigate();
    const { t } = useTranslations();
    const entityData = useUserPage(id);

    const displayName = userDisplayName({
        user: entityData.entity as Record<string, string> | undefined,
        t
    });
    const user = entityData.entity;
    const blocked = Boolean(user && isUserBanned({ entity: user }));

    const headerProps = useUserHeaderProps({
        entity: entityData.entity as Record<string, unknown> | undefined,
        userId: id
    });

    const headerExtraActions = (
        <>
            <BanUserDialog
                userId={id}
                name={displayName}
                disabled={!user || blocked}
            />
            {blocked && (
                <UnbanUserDialog
                    userId={id}
                    name={displayName}
                    reason={user?.banReason}
                    expiresAt={user?.banExpires}
                />
            )}
            {user && (
                <DeleteRowButton
                    entityId={id}
                    entityName={displayName}
                    entityLabel={t('admin-entities.entities.user.singular')}
                    permission={PermissionEnum.USER_DELETE}
                    useDeleteMutation={useDeleteUserMutation}
                    variant="responsive"
                    onDeleted={() => navigate({ to: '/clientes/usuarios' })}
                />
            )}
        </>
    );

    const headerTabs = (
        <PageTabs
            tabs={userTabs}
            basePath={`/clientes/usuarios/${id}`}
            className="!mb-0 !border-b-0"
        />
    );

    return (
        <EntityPageBase
            entityType="user"
            entityId={id}
            initialMode="view"
            entityData={entityData}
            headerTitle={displayName}
            headerMedia={headerProps.media}
            headerSubtitle={headerProps.subtitle}
            headerBadges={headerProps.badges}
            headerExtraActions={headerExtraActions}
            headerTabs={headerTabs}
        >
            <div className="space-y-4">
                <EntityViewContent
                    entityType="user"
                    entityId={id}
                    sections={entityData.sections}
                    entity={entityData.entity || {}}
                    userPermissions={entityData.userPermissions}
                />
                <UserAccommodationsCard userId={id} />
                <UserRelatedLinksCard
                    userId={id}
                    permissions={entityData.userPermissions}
                    email={typeof user?.email === 'string' ? user.email : undefined}
                />
                <UserTrialSummaryCard
                    userId={id}
                    userName={displayName}
                />
                <UserPublicationsCard
                    userId={id}
                    permissions={entityData.userPermissions}
                />
                <AccountCloseOnRequestCard
                    userId={id}
                    onClosed={() => navigate({ to: '/clientes/usuarios' })}
                />
            </div>
        </EntityPageBase>
    );
}
