import type { OwnerListedUnitGroup } from '@repo/schemas';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import type { ListedCommonArea } from '../../hooks/useAccommodationCommonAreas';
import type { PhotoOwner } from '../../hooks/useOwnedPhotos';

const ROOT = 'admin-pages.gallery.owner';
const GENERAL = 'general';

/** Props of {@link GalleryOwnerFilter}. */
export interface GalleryOwnerFilterProps {
    /** Whose photos are shown. `null` is the general gallery. */
    readonly owner: PhotoOwner | null;
    readonly groups: readonly OwnerListedUnitGroup[];
    readonly areas: readonly ListedCommonArea[];
    /** Why it cannot be changed now: something is being saved, or an order is not saved yet. */
    readonly lock: 'saving' | 'unsavedOrder' | null;
    readonly onChange: (owner: PhotoOwner | null) => void;
}

/** Chooses whose photos the gallery of a complex or hotel shows (HOS-55). */
export function GalleryOwnerFilter({
    owner,
    groups,
    areas,
    lock,
    onChange
}: GalleryOwnerFilterProps) {
    const { t } = useTranslations();
    const id = useId();
    const owners: readonly PhotoOwner[] = [
        ...groups.map((group) => ({ kind: 'group' as const, id: group.id, name: group.name })),
        ...areas.map((area) => ({ kind: 'area' as const, id: area.id, name: area.name }))
    ];
    const optionsOf = (kind: PhotoOwner['kind']) => {
        const own = owners.filter((one) => one.kind === kind);
        if (own.length === 0) return null;
        return (
            <optgroup label={t(`${ROOT}.${kind === 'group' ? 'groups' : 'areas'}`)}>
                {own.map((one) => (
                    <option
                        key={one.id}
                        value={one.id}
                    >
                        {one.name}
                    </option>
                ))}
            </optgroup>
        );
    };

    return (
        <div className="space-y-1">
            <Label htmlFor={id}>{t(`${ROOT}.label`)}</Label>
            <select
                id={id}
                className="h-10 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
                value={owner?.id ?? GENERAL}
                disabled={lock !== null}
                aria-describedby={lock === 'unsavedOrder' ? `${id}-lock` : undefined}
                onChange={({ target }) =>
                    onChange(owners.find((one) => one.id === target.value) ?? null)
                }
            >
                <option value={GENERAL}>{t(`${ROOT}.general`)}</option>
                {optionsOf('group')}
                {optionsOf('area')}
            </select>
            {lock === 'unsavedOrder' ? (
                <p
                    id={`${id}-lock`}
                    className="text-muted-foreground text-xs"
                >
                    {t('admin-pages.gallery.order.leave')}
                </p>
            ) : null}
        </div>
    );
}
