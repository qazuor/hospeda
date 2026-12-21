/**
 * @file AdditionalDestinationsField.client.tsx
 * @description Add / remove the ADDITIONAL destinations of an experience in the
 * owner editor (HOS-2640).
 *
 * The primary destination (the `Select` above this field) is the experience's
 * base: detail page and breadcrumb. The experience also appears in the listing
 * of every additional destination. The total is capped at
 * `EXPERIENCE_MAX_DESTINATIONS` (primary included), the same for every plan.
 *
 * The component is controlled: it receives the chosen ids and reports the next
 * list through `onChange`. Names are resolved from the `destinations` option
 * list the editor already loaded, never fetched here.
 */

import { EXPERIENCE_MAX_DESTINATIONS } from '@repo/schemas';
import { type JSX, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { Select } from '@/components/account/ui/Select';
import type { DestinationOption } from '@/components/listing/destination-option';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './AdditionalDestinationsField.module.css';
import { LISTING_FIELD_PREFIX } from './field-ids';

/** Props for {@link AdditionalDestinationsField}. */
export interface AdditionalDestinationsFieldProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** Every destination the owner can pick, as loaded by the editor. */
    readonly destinations: readonly DestinationOption[];
    /** Id of the primary destination (`''` while none is chosen). */
    readonly primaryDestinationId: string;
    /** Ids of the additional destinations chosen so far. */
    readonly selectedIds: readonly string[];
    /** Receives the next list of additional destination ids. */
    readonly onChange: (next: readonly string[]) => void;
}

/**
 * Additional destinations editor field.
 *
 * @param props - See {@link AdditionalDestinationsFieldProps}.
 * @returns The field: hint, chosen list, add control and the "N of 5" note.
 */
export function AdditionalDestinationsField({
    locale,
    destinations,
    primaryDestinationId,
    selectedIds,
    onChange
}: AdditionalDestinationsFieldProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [pendingId, setPendingId] = useState('');

    const nameOf = (id: string): string =>
        destinations.find((destination) => destination.id === id)?.name ?? id;

    // A primary that is not chosen yet still counts as one of the slots only
    // when it is set; the cap protects the real total the API will see.
    const total = (primaryDestinationId ? 1 : 0) + selectedIds.length;
    const limitReached = total >= EXPERIENCE_MAX_DESTINATIONS;
    const addable = destinations.filter(
        (destination) =>
            destination.id !== primaryDestinationId && !selectedIds.includes(destination.id)
    );
    // The pending choice may have become unavailable (primary changed to it).
    const pendingValue = addable.some((destination) => destination.id === pendingId)
        ? pendingId
        : '';

    const handleAdd = (): void => {
        if (!pendingValue || limitReached) return;
        onChange([...selectedIds, pendingValue]);
        setPendingId('');
    };

    return (
        <div
            className={styles.field}
            data-testid="additional-destinations"
        >
            <p className={styles.hint}>
                {t(
                    'listing.owner.editor.sections.additionalDestinations.hint',
                    'El destino principal es la base de la experiencia: define su página de detalle y el recorrido de navegación. La experiencia también aparece en el listado de cada destino adicional.'
                )}
            </p>

            {selectedIds.length > 0 ? (
                <ul
                    className={styles.list}
                    aria-label={t(
                        'listing.owner.editor.sections.additionalDestinations.label',
                        'Otros destinos donde se ofrece'
                    )}
                >
                    {selectedIds.map((id) => {
                        const name = nameOf(id);
                        return (
                            <li
                                key={id}
                                className={styles.item}
                            >
                                <span className={styles.name}>{name}</span>
                                <Button
                                    variant="danger-ghost"
                                    size="sm"
                                    aria-label={t(
                                        'listing.owner.editor.sections.additionalDestinations.removeAria',
                                        'Quitar {{name}}',
                                        { name }
                                    )}
                                    onClick={() => {
                                        onChange(selectedIds.filter((other) => other !== id));
                                    }}
                                >
                                    {t(
                                        'listing.owner.editor.sections.additionalDestinations.remove',
                                        'Quitar'
                                    )}
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className={styles.hint}>
                    {t(
                        'listing.owner.editor.sections.additionalDestinations.none',
                        'Todavía no agregaste otros destinos.'
                    )}
                </p>
            )}

            <div className={styles.addRow}>
                <Field
                    locale={locale}
                    idParts={{ prefix: LISTING_FIELD_PREFIX, name: 'additionalDestinationIds' }}
                    className={styles.addSelect}
                    label={t(
                        'listing.owner.editor.sections.additionalDestinations.selectLabel',
                        'Agregar un destino'
                    )}
                >
                    <Select
                        value={pendingValue}
                        disabled={limitReached}
                        onChange={(event) => {
                            setPendingId(event.target.value);
                        }}
                    >
                        <option value="">
                            {t(
                                'listing.owner.editor.sections.additionalDestinations.selectPlaceholder',
                                'Elegí un destino'
                            )}
                        </option>
                        {addable.map((destination) => (
                            <option
                                key={destination.id}
                                value={destination.id}
                            >
                                {destination.name}
                            </option>
                        ))}
                    </Select>
                </Field>
                <Button
                    variant="secondary"
                    disabled={limitReached || pendingValue === ''}
                    aria-label={t(
                        'listing.owner.editor.sections.additionalDestinations.addAria',
                        'Agregar el destino elegido'
                    )}
                    onClick={handleAdd}
                >
                    {t('listing.owner.editor.sections.additionalDestinations.add', 'Agregar')}
                </Button>
            </div>

            <p
                className={styles.count}
                aria-live="polite"
            >
                {limitReached
                    ? t(
                          'listing.owner.editor.sections.additionalDestinations.limitReached',
                          'Llegaste al máximo de destinos. Quitá uno para agregar otro.'
                      )
                    : null}{' '}
                {t(
                    'listing.owner.editor.sections.additionalDestinations.count',
                    '{{count}} de {{limit}} destinos',
                    { count: total, limit: EXPERIENCE_MAX_DESTINATIONS }
                )}
            </p>
        </div>
    );
}
