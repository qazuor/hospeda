/**
 * @file ListingPreviewLink.client.tsx
 * @description The «Copiar link de vista previa» block of the listing hub (HOS-354).
 *
 * Issues the secret link that shows an unpublished listing as if it were published.
 * The link lives only in this component's memory: the status endpoint never returns
 * it, so a lost link is replaced by a new one, which voids the previous. With a live
 * link the block says so before the owner creates another.
 */

import { LISTING_PREVIEW_TTL_DAYS } from '@repo/schemas';
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { listingPreviewLinkApi } from '@/lib/api/endpoints-listing-preview';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    buildListingPreviewUrl,
    type ListingPreviewVerticalSlug
} from '@/lib/listing-preview/listing-preview-url';
import { CalendarSyncMessage } from './CalendarSyncMessage.client';
import styles from './ListingPreviewLink.module.css';

/** Props for {@link ListingPreviewLink}. */
export interface ListingPreviewLinkProps {
    readonly listingId: string;
    readonly vertical: ListingPreviewVerticalSlug;
    readonly locale: SupportedLocale;
}

type Busy = 'issuing' | 'revoking' | null;
type Feedback = { readonly kind: 'success' | 'error' | 'info'; readonly message: string };

/** Creates, copies and revokes the preview link of one unpublished listing. */
export function ListingPreviewLink({
    listingId,
    vertical,
    locale
}: ListingPreviewLinkProps): JSX.Element {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [expiresAt, setExpiresAt] = useState<Date | string | null>(null);
    const [busy, setBusy] = useState<Busy>(null);
    const [feedback, setFeedback] = useState<Feedback | null>(null);
    const [url, setUrl] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        let cancelled = false;
        listingPreviewLinkApi.status({ vertical, id: listingId }).then((result) => {
            // A link created meanwhile wins over this older answer.
            if (!cancelled && result.ok && result.data.active)
                setExpiresAt((current) => current ?? result.data.expiresAt);
        });
        return () => {
            cancelled = true;
        };
    }, [listingId, vertical]);

    useEffect(() => {
        if (url && feedback?.kind === 'info') inputRef.current?.select();
    }, [url, feedback]);

    const showError = useCallback(() => {
        setFeedback({
            kind: 'error',
            message: t(
                'listing.preview.link.error',
                'No pudimos completar la acción. Probá de nuevo.'
            )
        });
    }, [t]);

    const handleIssue = async (): Promise<void> => {
        setBusy('issuing');
        setFeedback(null);
        const result = await listingPreviewLinkApi.issue({ vertical, id: listingId });
        setBusy(null);
        if (!result.ok) return showError();
        const nextUrl = buildListingPreviewUrl({
            origin: window.location.origin,
            vertical,
            locale,
            slug: result.data.slug,
            token: result.data.token
        });
        setUrl(nextUrl);
        setExpiresAt(result.data.expiresAt);
        try {
            await navigator.clipboard.writeText(nextUrl);
            setFeedback({
                kind: 'success',
                message: t(
                    'listing.preview.link.copied',
                    'Link copiado. Guardalo: no lo volvemos a mostrar.'
                )
            });
        } catch {
            // No clipboard permission: the field below holds the link, selected for a manual copy.
            setFeedback({
                kind: 'info',
                message: t(
                    'listing.preview.link.copyManual',
                    'Copiá este link. No lo volvemos a mostrar.'
                )
            });
        }
    };

    const handleRevoke = async (): Promise<void> => {
        setBusy('revoking');
        setFeedback(null);
        const result = await listingPreviewLinkApi.revoke({ vertical, id: listingId });
        setBusy(null);
        if (!result.ok) return showError();
        setUrl(null);
        setExpiresAt(null);
        setFeedback({
            kind: 'info',
            message: t('listing.preview.link.revoked', 'Link anulado. Ya no se puede abrir.')
        });
    };

    const isActive = expiresAt !== null;
    const title = t('listing.preview.link.title', 'Mostrá la ficha antes de publicarla');

    return (
        <section
            className={styles.section}
            aria-label={title}
        >
            <h2 className={styles.title}>{title}</h2>
            <p className={styles.text}>
                {t(
                    'listing.preview.link.hint',
                    'Creá un link para ver la ficha como si ya estuviera publicada. Lo puede abrir cualquiera que lo tenga, sin cuenta, y vence a los {{days}} días.',
                    { days: LISTING_PREVIEW_TTL_DAYS }
                )}
            </p>
            {isActive && (
                <p className={styles.text}>
                    {t(
                        'listing.preview.link.replaceHint',
                        'Hay un link activo hasta el {{date}}. Si creás uno nuevo, el anterior deja de funcionar.',
                        { date: formatDate({ date: expiresAt, locale }) }
                    )}
                </p>
            )}
            {feedback && (
                <CalendarSyncMessage kind={feedback.kind}>{feedback.message}</CalendarSyncMessage>
            )}
            {url && (
                <input
                    ref={inputRef}
                    className={styles.url}
                    type="text"
                    readOnly
                    value={url}
                    aria-label={t('listing.preview.link.linkLabel', 'Link de vista previa')}
                    onFocus={(event) => event.currentTarget.select()}
                />
            )}
            <div className={styles.actions}>
                <Button
                    variant="secondary"
                    loading={busy === 'issuing'}
                    disabled={busy !== null}
                    onClick={handleIssue}
                >
                    {isActive
                        ? t('listing.preview.link.replace', 'Crear un link nuevo')
                        : t('listing.preview.link.create', 'Copiar link de vista previa')}
                </Button>
                {isActive && (
                    <Button
                        variant="danger-ghost"
                        loading={busy === 'revoking'}
                        disabled={busy !== null}
                        onClick={handleRevoke}
                    >
                        {t('listing.preview.link.revoke', 'Anular link')}
                    </Button>
                )}
            </div>
        </section>
    );
}
