/**
 * @file PinAddressNotice.tsx
 * @description Offers the address of a moved pin without writing it (HOS-4567).
 */
import { resolvePinAddressSuggestion } from '@repo/utils';
import { useState } from 'react';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import type { GeocodingSuggestion } from '@/hooks/useGeocoding';
import { createT, type SupportedLocale } from '@/lib/i18n';
import styles from './EditorLocationFinder.module.css';

/** A pin the owner moved by hand; a new object on every move. */
export interface MovedPin {
    readonly key: string;
}

/** The typed address and how to apply a suggested one. */
export interface PinAddressTarget {
    readonly street: string;
    readonly number: string;
    readonly onApply: (found: { readonly street?: string; readonly number?: string }) => void;
}

/** Props of {@link PinAddressNotice}. */
export interface PinAddressNoticeProps {
    readonly locale: SupportedLocale;
    /** The last hand move, or `null` when the pin was not moved by hand. */
    readonly movedPin: MovedPin | null;
    /** Key of the current pin. */
    readonly pinKey: string | null;
    /** Reverse-geocoding answer and the point key it belongs to. */
    readonly reverse: GeocodingSuggestion | null;
    readonly answeredKey: string | null;
    readonly target: PinAddressTarget;
}

/**
 * Non-blocking «use this address?» notice. Silent unless the answer belongs to
 * the point the owner just moved the pin to and differs from the typed address.
 *
 * @param props - See {@link PinAddressNoticeProps}.
 * @returns The notice, or nothing.
 */
export function PinAddressNotice({
    locale,
    movedPin,
    pinKey,
    reverse,
    answeredKey,
    target
}: PinAddressNoticeProps) {
    const t = createT(locale);
    const [handled, setHandled] = useState<MovedPin | null>(null);

    if (!movedPin || movedPin === handled) return null;
    if (movedPin.key !== pinKey || answeredKey !== pinKey || !reverse) return null;
    const suggestion = resolvePinAddressSuggestion({
        typed: { street: target.street, number: target.number },
        found: reverse
    });
    if (!suggestion) return null;

    return (
        <Alert
            locale={locale}
            tone="info"
            title={t('host.properties.editor.location.addressSuggestion', undefined, {
                address: suggestion.label
            })}
        >
            <div className={styles.actions}>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                        setHandled(movedPin);
                        // Exactly what the notice showed: no number there empties the field.
                        target.onApply({
                            street: suggestion.street,
                            number: suggestion.number ?? ''
                        });
                    }}
                >
                    {t('host.properties.editor.location.addressSuggestionApply')}
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setHandled(movedPin)}
                >
                    {t('host.properties.editor.location.addressSuggestionDismiss')}
                </Button>
            </div>
        </Alert>
    );
}
