import { AddIcon } from '@repo/icons';
import { AdminSearchBaseSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, type SearchSchemaInput } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { FeatureFlagList } from '@/features/feature-flags/components/FeatureFlagList';
import { FlagStateFilterSchema } from '@/features/feature-flags/lib/flag-state';
import { useTranslations } from '@/hooks/use-translations';
import { decodeSearchText, useUrlSearchDraft } from '@/hooks/use-url-search-draft';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

const SEARCH_MAX_LENGTH = 200;

const searchText = z.preprocess(
    decodeSearchText,
    z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined)
);

const FlagListSearchSchema = z.object({
    page: AdminSearchBaseSchema.shape.page.catch(1),
    pageSize: AdminSearchBaseSchema.shape.pageSize.catch(20),
    q: searchText,
    status: FlagStateFilterSchema.optional().catch(undefined)
});

/** The features that can be turned on and off without a release. */
export const Route = createFileRoute('/_authed/plataforma/flags/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.FEATURE_FLAG_MANAGE),
    validateSearch: (search: Record<string, unknown> & SearchSchemaInput) =>
        FlagListSearchSchema.parse(search),
    component: FeatureFlagsPage
});

const normalizeSearch = (text: string) => text.trim().slice(0, SEARCH_MAX_LENGTH).trimEnd();
const readSearch = (value: unknown) => searchText.parse(value) ?? '';

function FeatureFlagsPage() {
    const { t } = useTranslations();
    const { page, pageSize, q, status } = Route.useSearch();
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
        <SidebarPageLayout
            title={menuTitle({ route: '/plataforma/flags' })}
            actions={
                <Button asChild>
                    <Link to="/plataforma/flags/new">
                        <AddIcon className="mr-2 h-4 w-4" />
                        {t('admin-pages.featureFlags.create')}
                    </Link>
                </Button>
            }
        >
            <FeatureFlagList
                filters={{ page, pageSize, q, status }}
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
                onClearFilters={() => {
                    takeDraft('');
                    void navigate({
                        search: (previous) => ({
                            ...previous,
                            q: undefined,
                            status: undefined,
                            page: 1
                        })
                    });
                }}
            />
        </SidebarPageLayout>
    );
}
