import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { FeatureFlagForm } from '@/features/feature-flags/components/FeatureFlagForm';
import { useFeatureFlagDetail } from '@/features/feature-flags/hooks/useFeatureFlags';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/flags/$id_/edit')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.FEATURE_FLAG_MANAGE),
    component: EditFeatureFlag
});

function EditFeatureFlag() {
    const { id } = Route.useParams();
    const { t } = useTranslations();
    const flag = useFeatureFlagDetail({ id });
    if (flag.isPending) return <p>{t('admin-pages.featureFlags.loading')}</p>;
    if (flag.isError) return <p role="alert">{t('admin-pages.featureFlags.detailError')}</p>;
    return (
        <FeatureFlagForm
            key={id}
            flag={flag.data}
        />
    );
}
