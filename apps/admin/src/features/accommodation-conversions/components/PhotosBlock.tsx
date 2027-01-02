import { getMediaUrl } from '@repo/media';
import type { AccommodationMedia } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { isApprovedPhoto } from '../hooks/useConversionListings';
import { placePhoto } from '../utils/plan-edits';
import { NewMark, PlanBlock, type PlanBlockProps, SELECT_CLASS } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions.photos';

/** Where each photo goes, and the only cover, which is one of the general ones. */
export function PhotosBlock({
    plan,
    facts,
    listings,
    newIds,
    isDisabled,
    onPlanChange
}: PlanBlockProps & { readonly newIds: ReadonlySet<string> }) {
    const { t } = useTranslations();
    const media = new Map<string, AccommodationMedia>(
        [...listings.values()].flatMap(({ photos }) => photos.map((photo) => [photo.id, photo]))
    );
    const shown = plan.photos.filter(({ photoId }) => !facts.archivedPhotoIds.has(photoId));
    const counts = new Map<string, number>();

    return (
        <PlanBlock
            title={t(`${ROOT}.title`)}
            hint={t(`${ROOT}.${facts.isExistingTarget ? 'existingHint' : 'hint'}`)}
        >
            {facts.archivedPhotoIds.size > 0 ? (
                <p className="text-muted-foreground text-sm">
                    {t(`${ROOT}.alreadyArchived`, { count: facts.archivedPhotoIds.size })}
                </p>
            ) : null}
            {shown.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t(`${ROOT}.empty`)}</p>
            ) : null}
            {!facts.isExistingTarget && shown.length > 0 && plan.coverPhotoId === null ? (
                <p className="text-sm">{t(`${ROOT}.noCover`)}</p>
            ) : null}
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {shown.map((photo) => {
                    const listingId = facts.photos.get(photo.photoId) ?? facts.targetId;
                    const number = (counts.get(listingId) ?? 0) + 1;
                    counts.set(listingId, number);
                    const name = t(`${ROOT}.name`, {
                        number,
                        listing: listings.get(listingId)?.name ?? listingId
                    });
                    const row = media.get(photo.photoId);
                    const isApproved = row !== undefined && isApprovedPhoto(row);
                    return (
                        <li
                            key={photo.photoId}
                            className="space-y-2 rounded-md border p-2"
                        >
                            {row ? (
                                <img
                                    src={getMediaUrl(row.url, { preset: 'thumbnail' })}
                                    alt={name}
                                    loading="lazy"
                                    className="aspect-video w-full rounded object-cover"
                                />
                            ) : null}
                            <p className="text-sm">
                                {name} {newIds.has(photo.photoId) ? <NewMark /> : null}
                            </p>
                            <select
                                className={SELECT_CLASS}
                                aria-label={t(`${ROOT}.destination`, { photo: name })}
                                disabled={isDisabled}
                                value={
                                    photo.destination === 'GROUP'
                                        ? photo.groupId
                                        : photo.destination
                                }
                                onChange={({ target }) =>
                                    onPlanChange(
                                        placePhoto({
                                            plan,
                                            photoId: photo.photoId,
                                            place: target.value
                                        })
                                    )
                                }
                            >
                                <option value="GENERAL">{t(`${ROOT}.general`)}</option>
                                {plan.groups.map((group) => (
                                    <option
                                        key={group.id}
                                        value={group.id}
                                    >
                                        {t(`${ROOT}.group`, { name: group.name })}
                                    </option>
                                ))}
                                <option value="ARCHIVED">{t(`${ROOT}.archived`)}</option>
                            </select>
                            {!facts.isExistingTarget && photo.destination === 'GENERAL' ? (
                                isApproved ? (
                                    <label className="flex items-center gap-2 text-sm">
                                        <input
                                            type="radio"
                                            name="conversion-cover"
                                            aria-label={t(`${ROOT}.coverOf`, { photo: name })}
                                            disabled={isDisabled}
                                            checked={plan.coverPhotoId === photo.photoId}
                                            onChange={() =>
                                                onPlanChange({
                                                    ...plan,
                                                    coverPhotoId: photo.photoId
                                                })
                                            }
                                        />
                                        {t(`${ROOT}.cover`)}
                                    </label>
                                ) : (
                                    <p className="text-muted-foreground text-xs">
                                        {t(`${ROOT}.notApproved`)}
                                    </p>
                                )
                            ) : null}
                        </li>
                    );
                })}
            </ul>
        </PlanBlock>
    );
}
