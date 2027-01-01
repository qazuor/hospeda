import { type AccommodationFamily, PermissionEnum } from '@repo/schemas';
import { useCallback, useState } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions } from '@/hooks/use-user-permissions';
import { useCommonAreas } from '../../hooks/useAccommodationCommonAreas';
import { useAccommodationUnits } from '../../hooks/useAccommodationUnits';
import type { PhotoOwner } from '../../hooks/useOwnedPhotos';
import { GalleryManager, type GalleryManagerProps } from '../GalleryManager';
import { GalleryOwnerFilter } from './GalleryOwnerFilter';
import { OwnedPhotosPanel } from './OwnedPhotosPanel';

/** Props of {@link AccommodationGallery}. */
export interface AccommodationGalleryProps
    extends Pick<GalleryManagerProps, 'accommodationId' | 'entityName' | 'isEntityLoading'> {
    /** What the listing is. Only a complex or hotel has photos of somebody else than itself. */
    readonly family: AccommodationFamily | null | undefined;
}

/**
 * The gallery of a listing. In a complex or hotel (HOS-55) it can show the photos of one unit group
 * or one common area instead of the general ones. A common listing keeps the usual gallery.
 */
export function AccommodationGallery({ family, ...gallery }: AccommodationGalleryProps) {
    if (!family || family === 'SINGLE') return <GalleryManager {...gallery} />;
    return <GalleryByOwner {...gallery} />;
}

function GalleryByOwner(gallery: Omit<AccommodationGalleryProps, 'family'>) {
    const { accommodationId, entityName } = gallery;
    const { t } = useTranslations();
    const [chosen, setChosen] = useState<PhotoOwner | null>(null);
    const [lock, setLock] = useState<'saving' | 'unsavedOrder' | null>(null);
    const lockWhileBusy = useCallback((isBusy: boolean) => setLock(isBusy ? 'saving' : null), []);
    const units = useAccommodationUnits({ accommodationId, enabled: true });
    const areas = useCommonAreas({ accommodationId, enabled: true });
    const canEditGroup = useHasAllPermissions([
        PermissionEnum.ACCOMMODATION_GALLERY_MANAGE,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
    ]);
    const canEditArea = useHasAllPermissions([
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
    ]);

    const listedGroups = units.data?.groups ?? [];
    const listedAreas = areas.data ?? [];
    const area = listedAreas.find(({ id }) => id === chosen?.id);
    // What was deleted in the meantime has no photos to show: back to the general ones.
    const isListed = area !== undefined || listedGroups.some(({ id }) => id === chosen?.id);
    const owner = isListed ? chosen : null;
    const failed = units.isError ? units : areas.isError ? areas : null;

    return (
        <div className="space-y-6">
            <GalleryOwnerFilter
                owner={owner}
                groups={listedGroups}
                areas={listedAreas}
                lock={lock}
                onChange={setChosen}
            />
            {failed ? (
                <QueryErrorState
                    error={failed.error}
                    title={t('admin-pages.gallery.owner.loadError')}
                    onRetry={() => void Promise.all([units.refetch(), areas.refetch()])}
                />
            ) : null}
            {owner ? (
                <OwnedPhotosPanel
                    // An upload or an order that was started never passes to another owner.
                    key={owner.id}
                    accommodationId={accommodationId}
                    entityName={entityName}
                    owner={owner}
                    areaMediaIds={area?.mediaIds ?? []}
                    canEdit={owner.kind === 'group' ? canEditGroup : canEditArea}
                    onLockChange={setLock}
                />
            ) : (
                <GalleryManager
                    {...gallery}
                    // Until the areas are known, one of their photos could be offered as the cover.
                    isEntityLoading={gallery.isEntityLoading || areas.isLoading}
                    areas={listedAreas}
                    onBusyChange={lockWhileBusy}
                />
            )}
        </div>
    );
}
