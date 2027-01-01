import { CommercialProposalAdminSearchSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { z } from 'zod';
import { ListHeaderActions } from '@/components/layout/ListHeaderActions';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ProposalsListPage } from '@/features/billing-proposals/components/ProposalsListPage';
import { listTextSchema, useListTextFilters } from '@/hooks/use-list-text-filters';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

const { shape } = CommercialProposalAdminSearchSchema;

/** List of commercial proposals. The address keeps the page and the filters. */
export const Route = createFileRoute('/_authed/clientes/propuestas/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE),
    validateSearch: (search: Record<string, unknown> & SearchSchemaInput) =>
        z
            .object({
                page: shape.page.catch(1),
                pageSize: shape.pageSize.catch(20),
                status: shape.status.catch(undefined),
                q: listTextSchema
            })
            .parse(search),
    component: ProposalsRoute
});

function ProposalsRoute() {
    const { t } = useTranslations();
    const { page, pageSize, status, q } = Route.useSearch();
    const navigate = Route.useNavigate();
    const { draft, editDraft, changeFilters } = useListTextFilters<
        ReturnType<typeof Route.useSearch>
    >({ q, navigate: (input) => navigate(input) });

    return (
        <SidebarPageLayout
            titleKey="admin-commercial-proposals.common.title"
            actions={
                <ListHeaderActions
                    create={{
                        to: '/clientes/propuestas/new',
                        label: t('admin-commercial-proposals.editor.newProposal')
                    }}
                    settings={{
                        to: ADMIN_ROUTES.proposals.settings,
                        label: t('admin-commercial-proposals.settings.title')
                    }}
                />
            }
        >
            <ProposalsListPage
                filters={{ page, pageSize, status, q }}
                search={draft}
                onSearchChange={editDraft}
                onFiltersChange={(next) => changeFilters(next)}
                onClearFilters={() => changeFilters({ status: undefined, page: 1 }, '')}
            />
        </SidebarPageLayout>
    );
}
