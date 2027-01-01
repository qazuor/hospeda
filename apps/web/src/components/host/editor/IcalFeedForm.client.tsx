/**
 * @file IcalFeedForm.client.tsx
 * @description The `.ics` address form of a provider row (`CalendarProviderRow.client.tsx`), shared
 * by the first connection and by pasting a corrected address for a broken feed.
 */

import type { OccupancySourceEnum } from '@repo/schemas';
import { FieldError, fieldErrorId } from '@/components/ui/FieldError';
import type { TranslationFn } from '@/lib/i18n';
import type { ProviderRowBusy } from './CalendarProviderRow.client';
import styles from './CalendarSyncPanel.module.css';

/** Props for the shared iCal feed URL form. */
export interface IcalFeedFormProps {
    readonly t: TranslationFn;
    readonly provider: OccupancySourceEnum;
    readonly feedUrl: string;
    readonly onFeedUrlChange: (value: string) => void;
    /**
     * Invoked when the host confirms the feed URL (button click or Enter).
     * This is intentionally NOT a form `onSubmit`: the whole provider row is
     * rendered inside the accommodation editor's `<form>`, and a nested
     * `<form>` is invalid HTML — the browser drops it and the inner submit
     * falls through to a native GET on the outer form, reloading the page
     * without ever connecting. See the `<div>` (not `<form>`) below.
     */
    readonly onSubmitFeed: () => void;
    readonly busy: ProviderRowBusy;
    readonly submitLabel: string;
    readonly submitBusyLabel: string;
    readonly helpText: string;
    /** Client-side validation error for `feedUrl` (from `ConnectIcalBodySchema`), if any. */
    readonly feedUrlError?: string;
}

/** The `.ics` feed URL input + submit button, reused for connect and reconnect. */
export function IcalFeedForm({
    t,
    provider,
    feedUrl,
    onFeedUrlChange,
    onSubmitFeed,
    busy,
    submitLabel,
    submitBusyLabel,
    helpText,
    feedUrlError
}: IcalFeedFormProps) {
    const inputId = `ical-feed-url-${provider}`;
    const errorId = fieldErrorId(inputId);

    // A plain <div>, not a <form>: this markup is nested inside the editor's
    // own <form>, and nested forms are invalid HTML. Enter-to-submit is
    // preserved manually via the input's onKeyDown below.
    return (
        <div className={styles.icalForm}>
            <label htmlFor={inputId}>
                <span className={styles.fieldLabel}>
                    {t('host.properties.editor.calendarSync.feedUrlLabel', 'URL del feed .ics')}
                </span>
            </label>
            <input
                id={inputId}
                type="url"
                inputMode="url"
                className={styles.fieldInput}
                value={feedUrl}
                onChange={(event) => onFeedUrlChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        onSubmitFeed();
                    }
                }}
                placeholder={t(
                    'host.properties.editor.calendarSync.feedUrlPlaceholder',
                    'https://ejemplo.com/calendario.ics'
                )}
                disabled={busy !== null}
                aria-invalid={!!feedUrlError}
                aria-describedby={feedUrlError ? errorId : undefined}
                required
            />
            <FieldError
                id={errorId}
                message={feedUrlError}
            />
            <p className={styles.fieldHelp}>{helpText}</p>
            <button
                type="button"
                className={styles.primaryButton}
                onClick={onSubmitFeed}
                disabled={busy !== null}
            >
                {busy === 'connecting' ? submitBusyLabel : submitLabel}
            </button>
        </div>
    );
}
