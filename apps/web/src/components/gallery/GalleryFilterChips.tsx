/**
 * @file GalleryFilterChips.tsx
 * @description "Show photos of": one chip for all the photos, one for the place and one for each
 * group of units (HOS-55). Each chip carries its thumbnail, its name and how many photos it has.
 * The gallery island drives it; the photo page renders it on the server and a script drives it.
 */

import { FilterChips } from '@/components/account/ui/FilterChips';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import type { PhotoFilter } from '@/lib/units/gallery-filters';
import styles from './GalleryFilterChips.module.css';
import { buildLightboxThumbUrl } from './gallery-image-sources';

const ROOT = 'accommodations.units.gallery';

/** Props of {@link GalleryFilterChips}. */
export interface GalleryFilterChipsProps {
    readonly filters: readonly PhotoFilter<unknown>[];
    /** The chip that is pressed. */
    readonly value: string;
    /** Absent when the chips are server rendered. */
    readonly onSelect?: (id: string) => void;
    readonly locale: SupportedLocale;
}

/** The chips of a gallery, with their visible title. */
export function GalleryFilterChips({ filters, value, onSelect, locale }: GalleryFilterChipsProps) {
    const { t, tPlural } = createTranslations(locale);
    const label = t(`${ROOT}.label`);
    return (
        <div
            className={styles.root}
            data-gallery-filters=""
        >
            {/* The group already has this name: read once. */}
            <p
                className={styles.label}
                aria-hidden="true"
            >
                {label}
            </p>
            <FilterChips
                label={label}
                layout="scroll"
                value={value}
                onChange={(next) => {
                    if (next !== null) onSelect?.(next);
                }}
                items={filters.map((filter) => ({
                    value: filter.id,
                    label: <span lang={filter.labelLang}>{filter.label}</span>,
                    detail: tPlural(`${ROOT}.photos`, filter.count),
                    thumbnail: buildLightboxThumbUrl({ url: filter.cover }).src,
                    dataAttributes: { 'data-photo-filter': filter.id },
                    exclusive: true
                }))}
            />
        </div>
    );
}
