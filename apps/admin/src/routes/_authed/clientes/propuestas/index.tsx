import { CommercialProposalAdminSearchSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, type SearchSchemaInput } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { ProposalsListPage } from '@/features/billing-proposals/components/ProposalsListPage';
import type { ProposalFilters } from '@/features/billing-proposals/hooks';
import { useTranslations } from '@/hooks/use-translations';
import { decodeSearchText, useUrlSearchDraft } from '@/hooks/use-url-search-draft';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

const { shape } = CommercialProposalAdminSearchSchema;
const searchText = z.preprocess(decodeSearchText, shape.q.catch(undefined));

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
                q: searchText
            })
            .parse(search),
    component: ProposalsRoute
});

const normalizeSearch = (text: string) => text.trim().slice(0, 200).trimEnd();
const readSearch = (value: unknown) => searchText.parse(value) ?? '';

function ProposalsRoute() {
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
    const changeFilters = (next: Partial<ProposalFilters>, override?: string) => {
        // A filter must not lose the text still waiting to be searched.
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
            titleKey="admin-commercial-proposals.common.title"
            actions={
                <div className="flex gap-2">
                    <Button asChild>
                        <Link to="/clientes/propuestas/new">
                            {t('admin-commercial-proposals.editor.newProposal')}
                        </Link>
                    </Button>
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link to={ADMIN_ROUTES.proposals.settings}>
                            {t('admin-commercial-proposals.settings.title')}
                        </Link>
                    </Button>
                </div>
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
