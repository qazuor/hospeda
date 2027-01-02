/**
 * @file ChangeListingKind.client.tsx
 * @description "Change what I chose" (HOS-55 US-1): while a listing was never
 * published its owner turns it into a common one, a complex or a hotel.
 *
 * Used on the basic data page of the editor and on "draft created". A common
 * listing of an account without the function renders nothing.
 */

import { PublicationStatusEnum } from '@repo/schemas';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Alert } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { Skeleton } from '@/components/account/ui/Skeleton';
import { useAccommodationFamilies } from '@/components/host/create/use-accommodation-families';
import { ErrorBoundary } from '@/components/shared/ui/ErrorBoundary';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ChangeListingKind.module.css';
import type { ListingNow } from './ChangeListingKindForm';
import { loadChangeListingKindForm } from './load-change-listing-kind-form';

/** Props of {@link ChangeListingKind}. */
export interface ChangeListingKindProps extends ListingNow {
    /** Active UI locale. */
    readonly locale: SupportedLocale;
    /** The listing's `PublicationStatusEnum` value. */
    readonly publicationStatus: string;
    /** Where to go after the change. By default the page reloads. */
    readonly doneHref?: string;
}

/** What replaces the form when it could not be downloaded. */
function FormNotLoaded({
    locale,
    onRetry,
    onCancel
}: {
    readonly locale: SupportedLocale;
    readonly onRetry: () => void;
    readonly onCancel: () => void;
}) {
    const { t } = createTranslations(locale);
    const retryRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        retryRef.current?.focus();
    }, []);

    return (
        <Alert
            tone="danger"
            locale={locale}
            action={
                <div className={styles.actions}>
                    <Button
                        ref={retryRef}
                        variant="secondary"
                        onClick={onRetry}
                    >
                        {t('accommodation-units.create.change.retry')}
                    </Button>
                    {/* A browser may remember the failed download until a reload. */}
                    <Button
                        variant="secondary"
                        onClick={() => window.location.reload()}
                    >
                        {t('accommodation-units.create.change.reload')}
                    </Button>
                    <Button
                        variant="secondary"
                        onClick={onCancel}
                    >
                        {t('accommodation-units.create.change.cancel')}
                    </Button>
                </div>
            }
        >
            {t('accommodation-units.create.change.loadError')}
        </Alert>
    );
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

    const [loadAttempt, setLoadAttempt] = useState(0);
    // A new lazy component per attempt: React keeps the failure of the old one.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `loadAttempt` is what renews it
    const Form = useMemo(() => lazy(loadChangeListingKindForm), [loadAttempt]);

    const canUseFamilies = useAccommodationFamilies({ onEnabled: () => undefined });
    const isCommon = family === 'SINGLE';

    if (isCommon && !canUseFamilies) return null;

    const isLocked = wasRefused || publicationStatus !== PublicationStatusEnum.DRAFT;
    if (isLocked) {
        // A complex or hotel that is already public has nothing to ask for here.
        if (!isCommon && !wasRefused) return null;
        const commonKey = wasRefused
            ? 'accommodation-units.create.change.lockedSingle'
            : 'accommodation-units.create.change.requestOnly';
        return (
            <p
                ref={lockedRef}
                tabIndex={-1}
                className={styles.note}
            >
                {t(isCommon ? commonKey : 'accommodation-units.create.change.locked')}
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
        <ErrorBoundary
            key={loadAttempt}
            fallback={
                <FormNotLoaded
                    locale={locale}
                    onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
                    onCancel={close}
                />
            }
        >
            <Suspense
                fallback={
                    <Skeleton
                        shape="block"
                        locale={locale}
                    />
                }
            >
                <Form
                    {...listing}
                    family={family}
                    // With the function off a complex or hotel can only stay or stop being one.
                    offered={canUseFamilies ? undefined : ['SINGLE', family]}
                    doneHref={doneHref}
                    onCancel={close}
                    onLocked={lock}
                />
            </Suspense>
        </ErrorBoundary>
    );
}
