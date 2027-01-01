import { AdminAgreementListResponseSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, type SearchSchemaInput } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { AgreementsListScreen } from '@/features/billing-agreements/components/AgreementsListScreen';
import type { AgreementFilters } from '@/features/billing-agreements/hooks/useAgreements';
import { useTranslations } from '@/hooks/use-translations';
import { decodeSearchText, useUrlSearchDraft } from '@/hooks/use-url-search-draft';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

const searchText = z.preprocess(
    decodeSearchText,
    z.string().trim().max(200).optional().catch(undefined)
);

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
                q: searchText
            })
            .parse(search),
    component: AgreementsRoute
});

const normalizeSearch = (text: string) => text.trim().slice(0, 200).trimEnd();
const readSearch = (value: unknown) => searchText.parse(value) ?? '';

function AgreementsRoute() {
    const { t } = useTranslations();
    const { page, pageSize, status, q } = Route.useSearch();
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
    const changeFilters = (next: Partial<AgreementFilters>, override?: string) => {
        const text = takeDraft(override) || undefined;
        void navigate({
            search: (previous) => ({
                ...previous,
                ...next,
                q: text,
                page: text === previous.q ? (next.page ?? previous.page) : 1
            })
        });
    };

    return (
        <SidebarPageLayout
            titleKey="admin-billing.agreements.list.title"
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        disabled
                        aria-describedby="agreement-creation-unavailable"
                    >
                        {t('admin-billing.agreements.list.newAgreement')}
                    </Button>
                    <span
                        id="agreement-creation-unavailable"
                        className="text-muted-foreground text-sm"
                    >
                        {t('admin-billing.agreements.list.creationUnavailable')}
                    </span>
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link to={ADMIN_ROUTES.agreements.settings}>
                            {t('admin-billing.agreements.settings.title')}
                        </Link>
                    </Button>
                </div>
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
