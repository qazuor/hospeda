import { ADMIN_PANEL_PATHS } from '@repo/config';
import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';

/** Links gallery operators who can review photos to the pending queue. */
export function PhotoQueueLink() {
    const { t } = useTranslations();
    const canReview = useHasPermission(PermissionEnum.LISTING_MODERATE);
    if (!canReview) return null;
    return (
        <Link
            className="text-sm underline"
            to={ADMIN_PANEL_PATHS.pendingPhotos.path()}
            search={{}}
        >
            {t('admin-pages.photoQueue.galleryLink')}
        </Link>
    );
}
