import { AdminListingFixRequestListQuerySchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { FixRequestsScreen } from '@/features/listing-fix-requests/components/FixRequestsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Route for the pending listing fix request queue. */
export const Route = createFileRoute('/_authed/content/fix-requests/')({
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.LISTING_MODERATE),
    validateSearch: (search: Record<string, unknown> & SearchSchemaInput) => {
        const { page, vertical, ownerReported, overdue } =
            AdminListingFixRequestListQuerySchema.shape;
        return z
            .object({
                page: page.catch(1),
                vertical: vertical.catch(undefined),
                ownerReported: ownerReported.catch(undefined),
                overdue: overdue.catch(undefined)
            })
            .parse({ ...search, overdue: search.overdue === true ? 'true' : search.overdue });
    },
    component: FixRequestsPage
});

function FixRequestsPage() {
    const { page, ...filters } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <SidebarPageLayout titleKey="admin-entities.fixRequestList.title">
            <FixRequestsScreen
                filters={filters}
                page={page}
                onFiltersChange={(next) => void navigate({ search: { ...next, page: 1 } })}
                onPageChange={(next) =>
                    void navigate({ search: (prev) => ({ ...prev, page: next }) })
                }
            />
        </SidebarPageLayout>
    );
}
