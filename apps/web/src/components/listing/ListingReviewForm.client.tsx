/**
 * @file ListingReviewForm.client.tsx
 * @description Review-submission dialog of the venue and experience detail pages
 * (HOS-3255). The reviewer rates every applicable dimension, with an optional
 * title and comment; there is no overall score input, the API computes it.
 *
 * A submitted review is published at once unless the content filter holds it
 * (HOS-3116), so the success state follows the moderation state the API
 * persisted: "published" or "pending approval".
 *
 * Without the published dimension list it renders nothing.
 *
 * Hydration: rendered by a `client:visible` island.
 */

import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ListingReviewCta } from '@/components/listing/ListingReviewCta';
import { FieldError, fieldErrorId } from '@/components/ui/FieldError';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { useDialogHistoryBack } from '@/hooks/useDialogHistoryBack';
import { useReviewDimensionVotes } from '@/hooks/useReviewDimensionVotes';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    getReviewConfirmationText,
    type ReviewConfirmation,
    readReviewConfirmation
} from '@/lib/review-confirmation';
import {
    buildReviewRatingPayload,
    resolveOfferedReviewDimensions
} from '@/lib/venue/review-dimensions-view';
import styles from './ListingReviewForm.module.css';
import { ReviewDimensionFields } from './ReviewDimensionFields.client';

const TITLE_MAX = 120;
const TITLE_MIN = 3;
const CONTENT_MAX = 2000;
const CONTENT_MIN = 10;

/** Props of {@link ListingReviewForm}. */
export interface ListingReviewFormProps {
    /** Vertical whose catalog labels the dimensions. */
    readonly vertical: 'venue' | 'experience';
    /** API collection of the listing (`/api/v1/protected/<collection>/:id/reviews`). */
    readonly collection: 'venues' | 'experiences';
    /** UUID of the listing being reviewed. */
    readonly listingId: string;
    /** Listing name, shown as the dialog subtitle. */
    readonly listingName: string;
    /** Active locale for i18n. */
    readonly locale: SupportedLocale;
    /** Absolute API base URL (web app and API live on different hosts). */
    readonly apiUrl: string;
    /** Sign-in URL (with return path) shown to anonymous visitors. */
    readonly signInHref: string;
    readonly empty?: boolean;
    /** Ids of the applicable dimensions; absent on an older cached payload. */
    readonly dimensionIds?: readonly string[];
}

function joinApi(apiUrl: string, path: string): string {
    return `${apiUrl.replace(/\/$/, '')}${path}`;
}

/**
 * ListingReviewForm — authenticated review submission for a venue or experience.
 *
 * @param props - Component props (see {@link ListingReviewFormProps}).
 */
export function ListingReviewForm({
    vertical,
    collection,
    listingId,
    listingName,
    locale,
    apiUrl,
    signInHref,
    empty = false,
    dimensionIds
}: ListingReviewFormProps) {
    const { t } = createTranslations(locale);
    const { votes, setVote, reset: resetDimensionVotes } = useReviewDimensionVotes();

    // Session resolved client-side (HOS-369 WB0-4). Until it resolves the card
    // shows a disabled «write a review» button (also what the server renders), so
    // a signed-in visitor never reads «sign in» first.
    const { user, isResolved } = useAccountPermissions();
    const isAuthenticated = user !== null;
    const dialogRef = useRef<HTMLDialogElement>(null);

    const [open, setOpen] = useState<boolean>(false);
    const [title, setTitle] = useState<string>('');
    const [content, setContent] = useState<string>('');
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<boolean>(false);
    // Persists after the dialog closes so the page keeps a visible "under
    // review" banner — moderated reviews never appear in the list immediately
    // (Bug B9: make the pending state visible beyond the dialog).
    const [submitted, setSubmitted] = useState<boolean>(false);
    // What the API PERSISTED (HOS-3116): `published` for APPROVED, `pending` when the
    // content filter held the review. The confirmation follows it, never an assumption.
    const [confirmation, setConfirmation] = useState<ReviewConfirmation>('pending');
    const confirmationText = getReviewConfirmationText({ confirmation, t });

    const dimensions = resolveOfferedReviewDimensions({ vertical, dimensionIds });
    const rating = buildReviewRatingPayload({ dimensions, votes });
    const rated = rating !== undefined;
    const unratedLabels = dimensions
        .filter((dimension) => !votes[dimension.id])
        .map((dimension) => t(dimension.labelKey, dimension.id));
    const titleTrimmed = title.trim();
    const titleValid = titleTrimmed.length === 0 || titleTrimmed.length >= TITLE_MIN;
    const contentTrimmed = content.trim();
    const contentValid = contentTrimmed.length === 0 || contentTrimmed.length >= CONTENT_MIN;

    // Sync the native <dialog> with React state; showModal() traps focus + ESC.
    useEffect(() => {
        const dlg = dialogRef.current;
        if (!dlg) return;
        if (open && !dlg.open) {
            dlg.showModal();
        } else if (!open && dlg.open) {
            dlg.close();
        }
    }, [open]);

    const handleOpen = useCallback(() => {
        setSuccess(false);
        setError(null);
        setOpen(true);
    }, []);

    // Pending "reset after close" timer. Kept in a ref so unmount can cancel it:
    // a timer that outlives the component sets state on a gone tree (and, in
    // jsdom, after the environment was torn down).
    const resetTimerRef = useRef<number | null>(null);
    // In-flight submit; aborted on unmount so a late response cannot set state.
    const submitAbortRef = useRef<AbortController | null>(null);
    useEffect(
        () => () => {
            submitAbortRef.current?.abort();
            if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
        },
        []
    );

    const handleClose = useCallback(() => {
        setOpen(false);
        // Reset shortly after close so the closing animation doesn't flash the
        // empty form.
        if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = window.setTimeout(() => {
            resetTimerRef.current = null;
            setTitle('');
            setContent('');
            resetDimensionVotes();
            setError(null);
            setSuccess(false);
        }, 200);
    }, [resetDimensionVotes]);

    // Back button closes the dialog instead of leaving the page (HOS-334).
    // This form uses a native <dialog>, not the shared `Dialog`, so it wires
    // the hook directly — same pattern as AiChatWidget.
    useDialogHistoryBack({ isOpen: open, onClose: handleClose });

    const handleSubmit = useCallback(
        async (event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (!rated || submitting || !titleValid || !contentValid) return;
            setSubmitting(true);
            setError(null);
            const controller = new AbortController();
            submitAbortRef.current = controller;

            try {
                const response = await fetch(
                    joinApi(apiUrl, `/api/v1/protected/${collection}/${listingId}/reviews`),
                    {
                        method: 'POST',
                        credentials: 'include',
                        signal: controller.signal,
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            title: titleTrimmed || undefined,
                            content: contentTrimmed || undefined,
                            rating
                        })
                    }
                );

                if (!response.ok) {
                    let apiError: { code?: string; message?: string; reason?: string } | null =
                        null;
                    try {
                        const body = (await response.json()) as {
                            error?: { code?: string; message?: string; reason?: string };
                        };
                        apiError = body?.error ?? null;
                    } catch {
                        // body wasn't JSON
                    }
                    if (controller.signal.aborted) return;
                    setError(
                        translateApiError({
                            error: apiError,
                            locale,
                            fallback: t(
                                'review.form.errors.submitFailed',
                                'No pudimos enviar la reseña. Probá de nuevo.'
                            )
                        })
                    );
                    return;
                }

                setConfirmation(await readReviewConfirmation({ response }));
                setSuccess(true);
                setSubmitted(true);
            } catch {
                if (controller.signal.aborted) return;
                setError(
                    t(
                        'common.apiError.NETWORK_ERROR',
                        'No pudimos conectar con el servidor. Probá de nuevo.'
                    )
                );
            } finally {
                if (!controller.signal.aborted) setSubmitting(false);
            }
        },
        [
            apiUrl,
            collection,
            contentTrimmed,
            contentValid,
            listingId,
            locale,
            rated,
            rating,
            submitting,
            t,
            titleTrimmed,
            titleValid
        ]
    );

    if (dimensions.length === 0) return null;

    return (
        <>
            {submitted ? (
                <aside className={styles.card}>
                    <div className={styles.cardHeader}>
                        <span
                            className={styles.cardBadge}
                            aria-hidden="true"
                        >
                            <svg
                                viewBox="0 0 24 24"
                                width="18"
                                height="18"
                                fill="currentColor"
                                aria-hidden="true"
                                focusable="false"
                            >
                                <title>Estrella</title>
                                <path d="M12 2l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.6l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2z" />
                            </svg>
                        </span>
                        <h3
                            id="listing-review-card-title"
                            className={styles.cardTitle}
                        >
                            {confirmationText.title}
                        </h3>
                    </div>
                    <output className={styles.cardPending}>{confirmationText.banner}</output>
                </aside>
            ) : (
                <ListingReviewCta
                    locale={locale}
                    signInHref={signInHref}
                    empty={empty}
                    onOpen={isAuthenticated ? handleOpen : undefined}
                    pending={!isAuthenticated && !isResolved}
                />
            )}

            <dialog
                ref={dialogRef}
                className={`${styles.dialog} dialog-panel`}
                aria-labelledby="listing-review-dialog-title"
                onClose={() => setOpen(false)}
                onClick={(event) => {
                    // Click on the backdrop (outside content) closes the dialog.
                    if (event.target === dialogRef.current) handleClose();
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') handleClose();
                }}
            >
                <div className={styles.dialogInner}>
                    {success ? (
                        <output className={styles.successState}>
                            <span
                                className={styles.successBadge}
                                aria-hidden="true"
                            >
                                <svg
                                    viewBox="0 0 24 24"
                                    width="28"
                                    height="28"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                    focusable="false"
                                >
                                    <title>Reseña enviada</title>
                                    <polyline points="20 6 9 17 4 12" />
                                </svg>
                            </span>
                            <span className={styles.successMessage}>
                                {t('review.form.submitSuccess', 'Tu reseña fue enviada con éxito')}
                            </span>
                            <p className={styles.pendingNotice}>{confirmationText.notice}</p>
                            <button
                                type="button"
                                className={styles.secondaryButton}
                                onClick={handleClose}
                            >
                                {t('review.dialog.close', 'Cerrar')}
                            </button>
                        </output>
                    ) : (
                        <>
                            <header className={styles.dialogHeader}>
                                <div>
                                    <h3
                                        id="listing-review-dialog-title"
                                        className={styles.dialogTitle}
                                    >
                                        {t('review.list.writeReview', 'Escribir reseña')}
                                    </h3>
                                    <p className={styles.dialogSubtitle}>{listingName}</p>
                                </div>
                                <button
                                    type="button"
                                    className={styles.closeButton}
                                    onClick={handleClose}
                                    aria-label={t('review.dialog.close', 'Cerrar')}
                                >
                                    <svg
                                        viewBox="0 0 24 24"
                                        width="20"
                                        height="20"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden="true"
                                        focusable="false"
                                    >
                                        <title>Cerrar</title>
                                        <line
                                            x1="18"
                                            y1="6"
                                            x2="6"
                                            y2="18"
                                        />
                                        <line
                                            x1="6"
                                            y1="6"
                                            x2="18"
                                            y2="18"
                                        />
                                    </svg>
                                </button>
                            </header>

                            <form
                                className={styles.form}
                                onSubmit={handleSubmit}
                                noValidate
                            >
                                <div className={styles.ratingList}>
                                    <ReviewDimensionFields
                                        dimensions={dimensions}
                                        votes={votes}
                                        onVote={setVote}
                                        disabled={submitting}
                                        locale={locale}
                                    />
                                </div>

                                <label className={styles.field}>
                                    <span className={styles.fieldLabel}>
                                        {t('review.form.titleLabel', 'Título')}
                                        <span className={styles.fieldOptional}>
                                            {t('common.optional', 'Opcional')}
                                        </span>
                                    </span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={title}
                                        maxLength={TITLE_MAX}
                                        onChange={(event) => setTitle(event.target.value)}
                                        placeholder={t(
                                            'review.form.titlePlaceholder',
                                            'Resumen de tu experiencia'
                                        )}
                                        disabled={submitting}
                                        aria-invalid={!titleValid}
                                        aria-describedby={
                                            titleValid
                                                ? undefined
                                                : fieldErrorId('listing-review-title')
                                        }
                                    />
                                    <FieldError
                                        id={fieldErrorId('listing-review-title')}
                                        message={
                                            titleValid
                                                ? null
                                                : t(
                                                      'review.form.errors.titleMinLength',
                                                      'El título debe tener al menos 3 caracteres'
                                                  )
                                        }
                                    />
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.fieldLabel}>
                                        {t('review.form.contentLabel', 'Comentario')}
                                        <span className={styles.fieldOptional}>
                                            {t('common.optional', 'Opcional')}
                                        </span>
                                    </span>
                                    <textarea
                                        className={styles.textarea}
                                        value={content}
                                        maxLength={CONTENT_MAX}
                                        rows={4}
                                        onChange={(event) => setContent(event.target.value)}
                                        placeholder={t(
                                            'review.form.contentPlaceholder',
                                            'Contá tu experiencia en detalle...'
                                        )}
                                        disabled={submitting}
                                        aria-invalid={!contentValid}
                                        aria-describedby={
                                            contentValid
                                                ? 'listing-review-content-hint'
                                                : `listing-review-content-hint ${fieldErrorId('listing-review-content')}`
                                        }
                                    />
                                    <span
                                        id="listing-review-content-hint"
                                        className={styles.fieldHint}
                                    >
                                        {t(
                                            'review.form.contentHint',
                                            'Si escribís un comentario, tiene que tener al menos 10 caracteres.'
                                        )}
                                    </span>
                                    <span className={styles.charCounter}>
                                        {content.length}/{CONTENT_MAX}
                                    </span>
                                    <FieldError
                                        id={fieldErrorId('listing-review-content')}
                                        message={
                                            contentValid
                                                ? null
                                                : t(
                                                      'review.form.errors.contentMinLength',
                                                      'El comentario debe tener al menos 10 caracteres'
                                                  )
                                        }
                                    />
                                </label>

                                {error && (
                                    <p
                                        className={styles.errorMessage}
                                        role="alert"
                                    >
                                        {error}
                                    </p>
                                )}

                                <div className={styles.actions}>
                                    <button
                                        type="button"
                                        className={styles.secondaryButton}
                                        onClick={handleClose}
                                        disabled={submitting}
                                    >
                                        {t('review.form.cancelButton', 'Cancelar')}
                                    </button>
                                    <button
                                        type="submit"
                                        className={styles.submitButton}
                                        disabled={
                                            !rated || !titleValid || !contentValid || submitting
                                        }
                                    >
                                        {submitting && (
                                            <span
                                                className={styles.spinner}
                                                aria-hidden="true"
                                            />
                                        )}
                                        <span>
                                            {submitting
                                                ? t('review.form.submittingButton', 'Enviando...')
                                                : t('review.form.submitButton', 'Enviar reseña')}
                                        </span>
                                    </button>
                                </div>

                                {!rated && (
                                    <p
                                        className={styles.helpText}
                                        aria-live="polite"
                                    >
                                        {t(
                                            'review.form.dimensions.missing',
                                            'Para enviar, puntuá: {{aspects}}',
                                            { aspects: unratedLabels.join(', ') }
                                        )}
                                    </p>
                                )}
                            </form>
                        </>
                    )}
                </div>
            </dialog>
        </>
    );
}
