/**
 * @file UnitGroupAmenities.client.tsx
 * @description The amenities a group of units has for itself (HOS-55). The ones of the whole
 * listing are shown marked and cannot be changed here. They are saved with the form.
 */

import type { AccommodationFamily, UnitNoun } from '@repo/schemas';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Alert } from '@/components/account/ui';
import type { AmenityData } from '@/lib/api/types';
import { translateAmenityName } from '@/lib/catalog-names';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';
import { AmenityCatalogBrowser } from '../amenity-catalog/AmenityCatalogBrowser.client';
import styles from './UnitGroupPhotos.module.css';

const ROOT = 'accommodation-units.editor.amenities';
const NO_FEATURES: ReadonlySet<string> = new Set();

/** Props of {@link UnitGroupAmenities}. */
export interface UnitGroupAmenitiesProps {
    readonly locale: SupportedLocale;
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun;
    /** The catalog. */
    readonly amenities: readonly AmenityData[];
    /** The amenities of the group, as the form has them. */
    readonly amenityIds: readonly string[];
    /** The amenities of the whole listing. */
    readonly sharedAmenityIds: readonly string[];
    readonly onChange: (amenityIds: readonly string[]) => void;
}

/**
 * The card with the amenities of a group.
 *
 * @param props - See {@link UnitGroupAmenitiesProps}.
 */
export function UnitGroupAmenities({
    locale,
    family,
    unitNoun,
    amenities,
    amenityIds,
    sharedAmenityIds,
    onChange
}: UnitGroupAmenitiesProps) {
    const { t, tPlural } = createTranslations(locale);
    const shared = new Set(sharedAmenityIds);
    // They were of the group before being of everyone. Nobody chose to take them out.
    const nowShared = amenities.filter(({ id }) => shared.has(id) && amenityIds.includes(id));

    return (
        <EditorSection
            locale={locale}
            title={t(`${ROOT}.title`)}
            helpId={sectionHelpId({ vertical: 'accommodation', slug: 'unidades' })}
            subject={{ family, unitNoun }}
        >
            <div className={styles.body}>
                <p className={styles.help}>{t(`${ROOT}.help`)}</p>
                {nowShared.length > 0 ? (
                    <Alert
                        tone="info"
                        locale={locale}
                    >
                        {tPlural(`${ROOT}.nowShared`, nowShared.length, {
                            names: joinList({
                                items: nowShared.map(({ slug }) =>
                                    translateAmenityName({ t, name: slug })
                                ),
                                locale
                            })
                        })}
                    </Alert>
                ) : null}
                {amenities.length === 0 ? (
                    <p className={styles.help}>{t(`${ROOT}.empty`)}</p>
                ) : (
                    <AmenityCatalogBrowser
                        locale={locale}
                        amenities={amenities}
                        features={[]}
                        selectedAmenityIds={new Set(amenityIds.filter((id) => !shared.has(id)))}
                        selectedFeatureIds={NO_FEATURES}
                        onToggleAmenity={(id) =>
                            onChange(
                                amenityIds.includes(id)
                                    ? amenityIds.filter((other) => other !== id)
                                    : [...amenityIds, id]
                            )
                        }
                        onToggleFeature={() => {}}
                        locked={{ amenityIds: shared, label: t(`${ROOT}.shared`) }}
                    />
                )}
            </div>
        </EditorSection>
    );
}
