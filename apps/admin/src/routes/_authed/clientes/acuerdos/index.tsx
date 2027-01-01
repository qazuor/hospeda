import { AdminAgreementListResponseSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { z } from 'zod';
import { ListHeaderActions } from '@/components/layout/ListHeaderActions';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AgreementsListScreen } from '@/features/billing-agreements/components/AgreementsListScreen';
import { listTextSchema, useListTextFilters } from '@/hooks/use-list-text-filters';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/** Agreements list with permission-gated access and shareable search state. */
export const Route = createFileRoute('/_authed/clientes/acuerdos/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    validateSearch: (search: Record<string, unknown> & SearchSchemaInput) =>
        z
            .object({
                page: z.coerce.number().int().min(1).default(1).catch(1),
                pageSize: z.coerce.number().int().min(1).max(100).default(20).catch(20),
                status: AdminAgreementListResponseSchema.shape.items.element.shape.status
                    .optional()
                    .catch(undefined),
                q: listTextSchema
            })
            .parse(search),
    component: AgreementsRoute
});

function AgreementsRoute() {
    const { t } = useTranslations();
    const { page, pageSize, status, q } = Route.useSearch();
    const navigate = Route.useNavigate();
    const { draft, editDraft, changeFilters } = useListTextFilters<
        ReturnType<typeof Route.useSearch>
    >({ q, navigate: (input) => navigate(input) });

    return (
        <SidebarPageLayout
            titleKey="admin-billing.agreements.list.title"
            actions={
                <ListHeaderActions
                    create={{
                        to: ADMIN_ROUTES.agreements.create,
                        label: t('admin-billing.agreements.list.newAgreement')
                    }}
                    settings={{
                        to: ADMIN_ROUTES.agreements.settings,
                        label: t('admin-billing.agreements.settings.title')
                    }}
                />
            }
        >
            <AgreementsListScreen
                filters={{ page, pageSize, status, q }}
                search={draft}
                onSearchChange={editDraft}
                onFiltersChange={(next) => changeFilters(next)}
                onClearFilters={() => changeFilters({ status: undefined, page: 1 }, '')}
            />
        </SidebarPageLayout>
    );
}
