/**
 * @file UnpublishButton.client.tsx
 * @description React island that renders a "Despublicar" danger button with an
 * inline confirmation step.
 *
 * Flow:
 *  1. Idle  → shows the "Despublicar" button.
 *  2. Click → swaps to inline confirmation: "¿Confirmar? [Sí] [No]".
 *  3. Confirm (Sí) → calls POST /api/v1/protected/{vertical}/:id/unpublish,
 *                    disables UI while pending.
 *  4. Success → reloads the page via window.location.reload().
 *  5. Error   → shows inline error message, re-enables the button.
 *  6. No (cancel) → returns to step 1.
 *
 * @example
 * ```astro
 * <UnpublishButton
 *   client:load
 *   listingId={property.id}
 *   locale={locale}
 *   label={t('host.properties.card.actions.unpublish', 'Despublicar')}
 *   confirmText={t('host.properties.card.actions.unpublishConfirm', '...')}
 *   confirmYes={t('host.properties.card.actions.confirmYes', 'Sí, despublicar')}
 *   confirmNo={t('host.properties.card.actions.confirmNo', 'Cancelar')}
 * />
 * ```
 */

import { type JSX, useState } from 'react';
import { type PublishVerticalSlug, publishApi } from '@/lib/api/endpoints-protected';
import type { SupportedLocale } from '@/lib/i18n';
import styles from './UnpublishButton.module.css';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** State machine for the unpublish button. */
type UnpublishState = 'idle' | 'confirming' | 'pending' | 'error';

/**
 * Props for the UnpublishButton component.
 */
export interface UnpublishButtonProps {
    /** The ID of the listing to unpublish. */
    readonly listingId: string;
    /** Which vertical the listing belongs to. @default 'accommodation' */
    readonly vertical?: PublishVerticalSlug;
    /** Current locale — not used for logic but accepted for consistency with other islands. */
    readonly locale: SupportedLocale;
    /** Label for the main danger button (already-translated string). */
    readonly label: string;
    /** Confirmation text shown between the yes/no buttons (already-translated). */
    readonly confirmText: string;
    /** Label for the "Yes, unpublish" confirm button (already-translated). */
    readonly confirmYes: string;
    /** Label for the "Cancel" button (already-translated). */
    readonly confirmNo: string;
    /** Error message shown on API failure (already-translated). */
    readonly errorText: string;
    /**
     * Row 2 (HOS-1492): "the free trial keeps running", already-translated.
     * Passed by the card only when the listing-notices read says the trial is
     * running; absent otherwise (or when the read failed).
     */
    readonly trialNote?: string;
    /**
     * Row 25 (HOS-1492): the recurring boosts on this listing keep being
     * charged while unpublished, already-translated. Passed only when the read
     * counted any.
     */
    readonly recurringNote?: string;
    /** What happens to live reservations; venues and experiences only, already-translated. */
    readonly reservationsNote?: string;
    readonly recurringAddonNames?: readonly string[];
    readonly withdrawHref?: string;
    readonly withdrawLabel?: string;
    /**
     * Open straight on the confirmation step (HOS-2483): the card's action
     * menu already asked «Despublicar», so the dialog shows the question, not
     * a second button. @default false
     */
    readonly startConfirming?: boolean;
    /** Called when the person cancels the confirmation (the menu closes its dialog). */
    readonly onCancel?: () => void;
    /**
     * Called with `true` when the request starts and `false` when it fails, so
     * a host dialog can refuse to close while it is in flight (a closed dialog
     * would hide the error). A success reloads the page and never reports false.
     */
    readonly onPendingChange?: (pending: boolean) => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * UnpublishButton — danger action island for transitioning ACTIVE → INACTIVE.
 *
 * Renders inline using the shared AccountButton compact variants (BETA-143e)
 * composed by `./UnpublishButton.module.css`, matching PropertyCard's other
 * per-row action links.
 *
 * @param props - See `UnpublishButtonProps`.
 */
export function UnpublishButton({
    listingId,
    vertical = 'accommodation',
    locale: _locale,
    label,
    confirmText,
    confirmYes,
    confirmNo,
    errorText,
    trialNote,
    recurringNote,
    reservationsNote,
    recurringAddonNames,
    withdrawHref,
    withdrawLabel,
    startConfirming = false,
    onCancel,
    onPendingChange
}: UnpublishButtonProps): JSX.Element {
    const [state, setState] = useState<UnpublishState>(startConfirming ? 'confirming' : 'idle');
    const [apiError, setApiError] = useState<string | null>(null);

    /** User clicked the main "Despublicar" button → enter confirmation mode. */
    function handleRequestConfirm(): void {
        setApiError(null);
        setState('confirming');
    }

    /** User clicked "No" / Cancel → return to idle. */
    function handleCancel(): void {
        onCancel?.();
        setState('idle');
        setApiError(null);
    }

    /** User clicked "Sí, despublicar" → call the API. */
    async function handleConfirm(): Promise<void> {
        setState('pending');
        setApiError(null);
        onPendingChange?.(true);

        const result = await publishApi.unpublish({ vertical, id: listingId });

        if (!result.ok) {
            setApiError(errorText);
            setState('error');
            onPendingChange?.(false);
            return;
        }

        // Reload so the card re-renders with the new INACTIVE status.
        window.location.reload();
    }

    // ── Idle ──────────────────────────────────────────────────────────────
    if (state === 'idle' || state === 'error') {
        return (
            <span style={{ display: 'contents' }}>
                <button
                    type="button"
                    className={styles.danger}
                    onClick={handleRequestConfirm}
                >
                    {label}
                </button>
                {state === 'error' && apiError && (
                    <span
                        role="alert"
                        style={{
                            fontSize: '0.75rem',
                            color: 'var(--destructive)',
                            width: '100%',
                            marginTop: '2px'
                        }}
                    >
                        {apiError}
                    </span>
                )}
            </span>
        );
    }

    // ── Confirming ───────────────────────────────────────────────────────
    if (state === 'confirming') {
        return (
            <span
                style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '6px',
                    alignItems: 'center',
                    width: '100%'
                }}
            >
                <span
                    style={{
                        fontSize: '0.8125rem',
                        color: 'var(--core-foreground)',
                        width: '100%'
                    }}
                >
                    {confirmText}
                </span>
                {reservationsNote && (
                    <span
                        className={styles.note}
                        data-testid="unpublish-reservations-note"
                    >
                        {reservationsNote}
                    </span>
                )}
                {trialNote && (
                    <span
                        className={styles.note}
                        data-testid="unpublish-trial-note"
                    >
                        {trialNote}
                    </span>
                )}
                {recurringNote && (
                    <span
                        className={styles.note}
                        data-testid="unpublish-recurring-note"
                    >
                        {recurringNote}
                    </span>
                )}
                {recurringAddonNames?.map((name, index) => (
                    <span
                        className={styles.note}
                        data-testid="unpublish-recurring-addon"
                        // biome-ignore lint/suspicious/noArrayIndexKey: Catalog names can repeat; these static labels have no state.
                        key={`${name}-${index}`}
                    >
                        {name}
                    </span>
                ))}
                {withdrawHref && withdrawLabel && (
                    <a
                        className={styles.note}
                        data-testid="unpublish-recurring-withdraw-link"
                        href={withdrawHref}
                    >
                        {withdrawLabel}
                    </a>
                )}
                <button
                    type="button"
                    className={styles.danger}
                    onClick={handleConfirm}
                >
                    {confirmYes}
                </button>
                <button
                    type="button"
                    className={styles.secondary}
                    onClick={handleCancel}
                >
                    {confirmNo}
                </button>
            </span>
        );
    }

    // ── Pending ───────────────────────────────────────────────────────────
    return (
        <button
            type="button"
            className={styles.danger}
            disabled
            aria-busy="true"
        >
            {confirmYes}…
        </button>
    );
}
