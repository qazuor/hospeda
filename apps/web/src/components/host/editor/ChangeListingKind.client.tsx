/**
 * @file ChangeListingKind.client.tsx
 * @description "Change what I chose" (HOS-55 US-1): while a listing was never
 * published its owner turns it into a common one, a complex or a hotel.
 *
 * Used on the basic data page of the editor and on "draft created". A common
 * listing of an account without the function renders nothing.
 */

import { PublicationStatusEnum } from '@repo/schemas';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/account/ui/Button';
import { useAccommodationFamilies } from '@/components/host/create/use-accommodation-families';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ChangeListingKind.module.css';
import { ChangeListingKindForm, type ListingNow } from './ChangeListingKindForm';

/** Props of {@link ChangeListingKind}. */
export interface ChangeListingKindProps extends ListingNow {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** The listing's `PublicationStatusEnum` value. */
    readonly publicationStatus: string;
    /** Where to go after the change. By default the page reloads. */
    readonly doneHref?: string;
}

/**
 * The button and, once pressed, the choice.
 *
 * @param props - See {@link ChangeListingKindProps}
 * @returns The button, the text that replaces it in a published listing, or nothing
 */
export function ChangeListingKind({
    publicationStatus,
    doneHref,
    ...listing
}: ChangeListingKindProps) {
    const { locale, family = 'SINGLE' } = listing;
    const { t } = createTranslations(locale);
    const [isOpen, setIsOpen] = useState(false);
    const [wasRefused, setWasRefused] = useState(false);
    const openRef = useRef<HTMLButtonElement>(null);
    const lockedRef = useRef<HTMLParagraphElement>(null);

    const canUseFamilies = useAccommodationFamilies({ onEnabled: () => undefined });
    const isCommon = family === 'SINGLE';

    if (isCommon && !canUseFamilies) return null;

    const isLocked = wasRefused || publicationStatus !== PublicationStatusEnum.DRAFT;
    if (isLocked) {
        // A complex or hotel that is already public has nothing to ask for here.
        if (!isCommon && !wasRefused) return null;
        return (
            <p
                ref={lockedRef}
                tabIndex={-1}
                className={styles.note}
            >
                {t(
                    isCommon
                        ? 'accommodation-units.create.change.requestOnly'
                        : 'accommodation-units.create.change.locked'
                )}
            </p>
        );
    }

    function open(): void {
        flushSync(() => setIsOpen(true));
    }

    function close(): void {
        flushSync(() => setIsOpen(false));
        openRef.current?.focus();
    }

    function lock(): void {
        flushSync(() => setWasRefused(true));
        lockedRef.current?.focus();
    }

    if (!isOpen) {
        return (
            <div>
                <Button
                    ref={openRef}
                    variant="secondary"
                    onClick={open}
                >
                    {t('accommodation-units.create.change.button')}
                </Button>
            </div>
        );
    }

    return (
        <ChangeListingKindForm
            {...listing}
            family={family}
            // With the function off a complex or hotel can only stay or stop being one.
            offered={canUseFamilies ? undefined : ['SINGLE', family]}
            doneHref={doneHref}
            onCancel={close}
            onLocked={lock}
        />
    );
}
