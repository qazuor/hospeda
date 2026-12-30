import { AdminSubscriptionListQuerySchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { SubscriptionsListScreen } from '@/features/billing-subscriptions/components/SubscriptionsListScreen';
import { decodeSearchText, useUrlSearchDraft } from '@/hooks/use-url-search-draft';
import { requireAdminPermission } from '@/lib/admin-api-access';

const searchText = z.preprocess(
    decodeSearchText,
    AdminSubscriptionListQuerySchema.shape.q.catch(undefined)
);

/** Administrative subscription finder and list. */
export const Route = createFileRoute('/_authed/clientes/suscripciones/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    validateSearch: (search: Record<string, unknown> & SearchSchemaInput) =>
        AdminSubscriptionListQuerySchema.extend({
            page: AdminSubscriptionListQuerySchema.shape.page.catch(1),
            pageSize: AdminSubscriptionListQuerySchema.shape.pageSize.catch(20),
            q: searchText,
            userId: AdminSubscriptionListQuerySchema.shape.userId.catch(undefined),
            vertical: AdminSubscriptionListQuerySchema.shape.vertical.catch(undefined),
            status: AdminSubscriptionListQuerySchema.shape.status.catch(undefined)
        })
            .strip()
            .parse(search),
    component: SubscriptionsPage
});

const normalizeSearch = (text: string) => text.trim().slice(0, 254).trimEnd();
const readSearch = (value: unknown) => searchText.parse(value) ?? '';

function SubscriptionsPage() {
    const { q, userId, vertical, status, page, pageSize } = Route.useSearch();
    const navigate = Route.useNavigate();
    const commitSearch = useCallback(
        (text: string) => {
            void navigate({
                search: (previous) => ({ ...previous, q: text || undefined, page: 1 }),
                replace: true
            });
        },
        [navigate]
    );
    const { draft, editDraft, takeDraft } = useUrlSearchDraft({
        searchKey: 'q',
        initialValue: q ?? '',
        normalize: normalizeSearch,
        readText: readSearch,
        onCommit: commitSearch
    });
    return (
        <SidebarPageLayout titleKey="admin-billing.subscriptionAdmin.title">
            <SubscriptionsListScreen
                filters={{ q, userId, vertical, status, page, pageSize }}
                search={draft}
                onSearchChange={editDraft}
                onFiltersChange={(next) => {
                    const text = takeDraft() || undefined;
                    void navigate({
                        search: (previous) => ({
                            ...previous,
                            ...next,
                            q: text,
                            page: text === previous.q ? (next.page ?? previous.page) : 1
                        })
                    });
                }}
            />
        </SidebarPageLayout>
    );
}
