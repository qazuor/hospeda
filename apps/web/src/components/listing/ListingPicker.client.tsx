/**
 * @file ListingPicker.client.tsx
 * @description The one listing selector of the owner widgets (metrics, contacts,
 * messages, traffic). The page passes only the listings worth measuring, so the
 * first one is always a sensible preselection.
 */

import type { JSX } from 'react';
import { Field } from '@/components/account/ui/Field';
import { Select } from '@/components/account/ui/Select';
import type { SupportedLocale } from '@/lib/i18n';
import styles from './ListingPicker.module.css';

/** Props of {@link ListingPicker}. */
export interface ListingPickerProps {
    readonly locale: SupportedLocale;
    /** Visible label of the select. */
    readonly label: string;
    readonly listings: readonly { readonly id: string; readonly name: string }[];
    /** Id of the selected listing. */
    readonly value: string;
    readonly onChange: (id: string) => void;
}

/**
 * Kit select over the owner's listings. Renders nothing when there is nothing to
 * pick (zero or one listing).
 */
export function ListingPicker({
    locale,
    label,
    listings,
    value,
    onChange
}: ListingPickerProps): JSX.Element | null {
    if (listings.length < 2) return null;

    return (
        <Field
            label={label}
            locale={locale}
            className={styles.picker}
        >
            <Select
                value={value}
                onChange={(event) => onChange(event.currentTarget.value)}
            >
                {listings.map((listing) => (
                    <option
                        key={listing.id}
                        value={listing.id}
                    >
                        {listing.name}
                    </option>
                ))}
            </Select>
        </Field>
    );
}
