import { getFeatureFlagDefinition, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DeleteFeatureFlagDialog } from '@/features/feature-flags/components/DeleteFeatureFlagDialog';
import { FeatureFlagHistory } from '@/features/feature-flags/components/FeatureFlagHistory';
import { useFeatureFlagDetail } from '@/features/feature-flags/hooks/useFeatureFlags';
import { getFlagState } from '@/features/feature-flags/lib/flag-state';
import { buildRoleLabelKey } from '@/features/users/utils/role-label';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { formatShortDate } from '@/lib/format-helpers';

export const Route = createFileRoute('/_authed/plataforma/flags/$id')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.FEATURE_FLAG_MANAGE),
    component: ViewFeatureFlag
});

function ViewFeatureFlag() {
    const { id } = Route.useParams();
    const { t, tPlural } = useTranslations();
    const navigate = useNavigate();
    const [deleting, setDeleting] = useState(false);
    const detail = useFeatureFlagDetail({ id });
    if (detail.isPending) return <p>{t('admin-pages.featureFlags.loading')}</p>;
    if (detail.isError) return <p role="alert">{t('admin-pages.featureFlags.detailError')}</p>;
    const flag = detail.data;
    const state = getFlagState({ flag });
    const global = getFeatureFlagDefinition({ key: flag.key })?.scope === 'global';

    return (
        <div className="container mx-auto max-w-4xl space-y-6 py-8">
            <header className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="font-bold font-mono text-3xl">{flag.key}</h1>
                    <p className="text-muted-foreground">{flag.description}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button asChild>
                        <Link
                            to="/plataforma/flags/$id/edit"
                            params={{ id }}
                        >
                            {t('admin-pages.featureFlags.edit')}
                        </Link>
                    </Button>
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link to="/plataforma/flags">
                            {t('admin-pages.featureFlags.detail.back')}
                        </Link>
                    </Button>
                    <Button
                        variant="destructive"
                        onClick={() => setDeleting(true)}
                    >
                        {t('admin-pages.featureFlags.delete.action')}
                    </Button>
                </div>
            </header>
            <dl className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
                <div>
                    <dt>{t('admin-pages.featureFlags.columns.state')}</dt>
                    <dd>
                        <Badge>{t(`admin-pages.featureFlags.states.${state}`)}</Badge>
                    </dd>
                </div>
                <div>
                    <dt>{t('admin-pages.featureFlags.form.enabled')}</dt>
                    <dd>
                        {t(
                            flag.enabled
                                ? 'admin-pages.featureFlags.states.on'
                                : 'admin-pages.featureFlags.states.off'
                        )}
                    </dd>
                </div>
                {!global && (
                    <>
                        <div>
                            <dt>{t('admin-pages.featureFlags.form.forceOnUserIds')}</dt>
                            <dd>
                                {tPlural(
                                    'admin-pages.featureFlags.exceptions.users',
                                    flag.forceOnUserIds.length
                                )}
                            </dd>
                        </div>
                        <div>
                            <dt>{t('admin-pages.featureFlags.form.forceOffUserIds')}</dt>
                            <dd>
                                {tPlural(
                                    'admin-pages.featureFlags.exceptions.users',
                                    flag.forceOffUserIds.length
                                )}
                            </dd>
                        </div>
                        <div>
                            <dt>{t('admin-pages.featureFlags.form.enabledForRoles')}</dt>
                            <dd>
                                {flag.enabledForRoles
                                    .map((role) => t(buildRoleLabelKey({ role })))
                                    .join(', ') || t('admin-pages.featureFlags.exceptions.none')}
                            </dd>
                        </div>
                    </>
                )}
                <div>
                    <dt>{t('admin-pages.featureFlags.detail.createdAt')}</dt>
                    <dd>{formatShortDate({ date: flag.createdAt, locale: 'es' })}</dd>
                </div>
                <div>
                    <dt>{t('admin-pages.featureFlags.columns.updatedAt')}</dt>
                    <dd>{formatShortDate({ date: flag.updatedAt, locale: 'es' })}</dd>
                </div>
            </dl>
            {global && <p>{t('admin-pages.featureFlags.form.global')}</p>}
            <FeatureFlagHistory id={id} />
            {deleting && (
                <DeleteFeatureFlagDialog
                    flag={flag}
                    onClose={() => setDeleting(false)}
                    onDeleted={() => {
                        void navigate({ to: '/plataforma/flags' });
                    }}
                />
            )}
        </div>
    );
}
