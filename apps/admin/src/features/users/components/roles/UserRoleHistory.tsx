import type { TranslationKey } from '@repo/i18n';
import {
    RoleGrantActionEnum,
    RoleGrantReason,
    type RoleGrantReasonValue,
    UserRoleHistoryEntrySchema
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { entityRefTitle } from '@/components/entity-ref/entity-ref-text';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { userRoleKeys } from '@/features/users/hooks/useUserRoles';
import { buildRoleLabelKey } from '@/features/users/utils/role-label';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import { formatDateWithTime } from '@/lib/format-helpers';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

const route = '/api/v1/admin/users/:id/role-history';
const schema = paginatedSchema(UserRoleHistoryEntrySchema.extend({ at: z.iso.datetime() }));
const reasons = {
    [RoleGrantReason.SIGNUP]: 'admin-pages.access.users.roleHistory.reasons.signup',
    [RoleGrantReason.ACCOUNT_PROVISIONED]:
        'admin-pages.access.users.roleHistory.reasons.accountProvisioned',
    [RoleGrantReason.SIGNUP_AS_HOST]: 'admin-pages.access.users.roleHistory.reasons.signupAsHost',
    [RoleGrantReason.ADMIN_USER_CREATED]:
        'admin-pages.access.users.roleHistory.reasons.adminUserCreated',
    [RoleGrantReason.ADMIN_ASSIGN_ROLE]:
        'admin-pages.access.users.roleHistory.reasons.adminAssignRole',
    [RoleGrantReason.ACCOMMODATION_CREATED]:
        'admin-pages.access.users.roleHistory.reasons.accommodationCreated',
    [RoleGrantReason.ACCOMMODATION_ACTIVATED]:
        'admin-pages.access.users.roleHistory.reasons.accommodationActivated',
    [RoleGrantReason.LAST_ACCOMMODATION_ARCHIVED]:
        'admin-pages.access.users.roleHistory.reasons.lastAccommodationArchived',
    [RoleGrantReason.LISTING_CREATED]:
        'admin-pages.access.users.roleHistory.reasons.listingCreated',
    [RoleGrantReason.PARTNER_CLAIMED]:
        'admin-pages.access.users.roleHistory.reasons.partnerClaimed',
    [RoleGrantReason.SEED]: 'admin-pages.access.users.roleHistory.reasons.seed'
} satisfies Record<RoleGrantReasonValue, TranslationKey>;

function reasonKey(reason: string): TranslationKey | undefined {
    return Object.hasOwn(reasons, reason) ? reasons[reason as RoleGrantReasonValue] : undefined;
}

/** Shows the audit trail of role grants and revocations for one user. */
export function UserRoleHistory({ userId }: { readonly userId: string }) {
    const { t } = useTranslations();
    const [page, setPage] = useState(1);
    const { data, isPending, isError } = useQuery({
        queryKey: [...userRoleKeys.detail(userId), 'history', page],
        queryFn: async ({ signal }) => {
            const response = await fetchApi({
                path: `/api/v1/admin/users/${userId}/role-history?page=${page}`,
                route,
                schema,
                signal
            });
            return response.data;
        }
    });

    // Only actors the history could not name are looked up, in one batch.
    const unnamed = useEntityRefs({
        refs: (data?.items ?? []).flatMap(({ by }) =>
            by && !by.name ? [{ type: 'user', id: by.id }] : []
        )
    });
    const actorName = (by: { readonly id: string; readonly name: string | null } | null) => {
        if (!by) return t('admin-pages.access.users.roleHistory.system');
        if (by.name) return by.name;
        if (unnamed.loadError) return t('admin-common.entityRef.loadError');
        const person = unnamed.refFor({ type: 'user', id: by.id });
        return person
            ? entityRefTitle({ entity: person, t })
            : t('admin-common.listStates.loading');
    };

    // A link to somebody who could not be read would open an error or an empty page.
    const canOpenActor = (by: { readonly id: string; readonly name: string | null }) =>
        Boolean(by.name) || unnamed.refFor({ type: 'user', id: by.id })?.status === 'ok';

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-pages.access.users.roleHistory.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
                {isPending ? <p role="status">{t('common.loading')}</p> : null}
                {isError ? (
                    <p role="alert">{t('admin-pages.access.users.roleHistory.error')}</p>
                ) : null}
                {data && !isError ? (
                    data.items.length === 0 ? (
                        <p>{t('admin-pages.access.users.roleHistory.empty')}</p>
                    ) : (
                        <ul className="divide-y">
                            {data.items.map(({ id, role, action, at, by, reason }) => {
                                const key = reason ? reasonKey(reason) : undefined;
                                const actor = actorName(by);
                                return (
                                    <li
                                        className="py-2"
                                        key={id}
                                    >
                                        <time dateTime={at}>
                                            {formatDateWithTime({ date: at })}
                                        </time>
                                        {' — '}
                                        {t(
                                            action === RoleGrantActionEnum.GRANT
                                                ? 'admin-pages.access.users.roleHistory.granted'
                                                : 'admin-pages.access.users.roleHistory.revoked',
                                            { actor, role: t(buildRoleLabelKey({ role })) }
                                        )}
                                        {by && canOpenActor(by) ? (
                                            <Link
                                                to={ADMIN_ROUTES.users.detail}
                                                params={{ id: by.id }}
                                                className="ml-2 underline"
                                            >
                                                {t(
                                                    'admin-pages.access.users.roleHistory.viewActor'
                                                )}
                                            </Link>
                                        ) : null}
                                        {reason ? (
                                            <p className="text-muted-foreground">
                                                {t('admin-pages.access.users.roleHistory.reason', {
                                                    reason: key ? t(key) : reason
                                                })}
                                            </p>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </ul>
                    )
                ) : null}
                {unnamed.loadError ? <EntityRef loadError={unnamed.loadError} /> : null}
                {page > 1 || (data?.pagination.totalPages ?? 0) > 1 ? (
                    <div className="flex gap-2">
                        <Button
                            disabled={page === 1}
                            onClick={() => setPage(page - 1)}
                            size="sm"
                            variant="outline"
                        >
                            {t('admin-pages.access.users.roleHistory.previous')}
                        </Button>
                        <Button
                            disabled={!data || page >= data.pagination.totalPages}
                            onClick={() => setPage(page + 1)}
                            size="sm"
                            variant="outline"
                        >
                            {t('common.next')}
                        </Button>
                    </div>
                ) : null}
            </CardContent>
        </Card>
    );
}
