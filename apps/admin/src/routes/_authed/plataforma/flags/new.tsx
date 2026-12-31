import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { FeatureFlagForm } from '@/features/feature-flags/components/FeatureFlagForm';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/flags/new')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.FEATURE_FLAG_MANAGE),
    component: FeatureFlagForm
});
