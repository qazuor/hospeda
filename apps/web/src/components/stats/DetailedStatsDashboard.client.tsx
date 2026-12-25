/**
 * @file DetailedStatsDashboard.client.tsx
 * @description Detailed mode of the public stats page (HOS-3217 F2): the same cards
 * with EXACT figures, the extra breakdowns and a free date range, for the holder of
 * a personal link. Every query is `POST /api/v1/public/stats-access/query` with the
 * token in the body; the answer is computed live and never cached.
 *
 * The token lives only in memory here (the gate hands it down). It is never put in
 * a URL, a header, a log or any storage.
 */

import {
    PUBLIC_STATS_DETAIL_MAX_DAYS,
    PUBLIC_STATS_SCOPES,
    type PublicStatsAccessSessionResponse,
    type PublicStatsDetailResponse,
    PublicStatsDetailResponseSchema,
    type PublicStatsScope
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import styles from './PublicStatsDashboard.module.css';
import { formatStatDate, resolveTrackingModeNote, type StatsLocale } from './public-stats-format';
import { type PublicStatsCopy, StatsScopeView } from './StatsScopeView';

/** Copy of the detailed mode (the `detail` block of the page copy). */
export interface DetailCopy {
    /** Page intro of the detailed mode: the figures are exact, so it never says "rounded". */
    readonly lede: string;
    /** Footer note of the detailed mode (replaces the public rounding note). */
    readonly footerNote: string;
    readonly banner: string;
    readonly expires: string;
    readonly queryError: string;
    readonly degraded: string;
    readonly fromLabel: string;
    readonly toLabel: string;
    readonly apply: string;
    readonly customRange: string;
    readonly exactNote: string;
    readonly loadingDetail: string;
    readonly presetLabel: string;
    /** Help of the contacts card: here it counts every contact and link tap, not only two. */
    readonly contactClicksHelp: string;
}

/** Props of {@link DetailedStatsDashboard}. */
export interface DetailedStatsDashboardProps {
    readonly locale: StatsLocale;
    readonly copy: PublicStatsCopy;
    readonly detail: DetailCopy;
    readonly apiUrl: string;
    readonly token: string;
    readonly session: PublicStatsAccessSessionResponse;
    /**
     * Called when the API refuses the token mid-session (answers 404: the link was
     * revoked or expired while the page was open). The gate drops the session and
     * shows the public view; the dashboard never retries a refused token.
     */
    readonly onInvalid: () => void;
}

type Window = { readonly from: string; readonly to: string };
type LoadState =
    | { readonly status: 'loading' }
    | { readonly status: 'error' }
    | { readonly status: 'ready'; readonly view: PublicStatsDetailResponse };

/** Days between the two ends, inclusive. Inputs are `YYYY-MM-DD`. */
const spanDays = ({ from, to }: Window): number =>
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

const fill = (template: string, values: Readonly<Record<string, string>>): string =>
    Object.entries(values).reduce(
        (text, [key, value]) => text.replace(`{{${key}}}`, value),
        template
    );

/** The detailed body: banner, filters with a calendar, and the cards. */
export function DetailedStatsDashboard({
    locale,
    copy,
    detail,
    apiUrl,
    token,
    session,
    onInvalid
}: DetailedStatsDashboardProps) {
    const first = session.ranges.find((r) => r.key === 'last30d') ?? session.ranges[0];
    const [windowSel, setWindowSel] = useState<Window>({
        from: first?.from ?? session.today,
        to: first?.to ?? session.today
    });
    const [draft, setDraft] = useState<Window>(windowSel);
    const [scope, setScope] = useState<PublicStatsScope>('all');
    const [state, setState] = useState<LoadState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);

    // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry trigger, not a value the effect reads.
    useEffect(() => {
        const controller = new AbortController();
        setState({ status: 'loading' });
        (async () => {
            try {
                const response = await fetch(`${apiUrl}/api/v1/public/stats-access/query`, {
                    method: 'POST',
                    credentials: 'omit',
                    referrerPolicy: 'no-referrer',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ token, scope, from: windowSel.from, to: windowSel.to }),
                    signal: controller.signal
                });
                if (response.status === 404) {
                    if (!controller.signal.aborted) onInvalid();
                    return;
                }
                if (!response.ok) throw new Error(String(response.status));
                const body = (await response.json()) as { data?: unknown };
                const parsed = PublicStatsDetailResponseSchema.safeParse(body.data);
                if (!parsed.success) throw new Error('shape');
                setState({ status: 'ready', view: parsed.data });
            } catch {
                if (!controller.signal.aborted) setState({ status: 'error' });
            }
        })();
        return () => controller.abort();
    }, [apiUrl, token, scope, windowSel, attempt, onInvalid]);

    const view = state.status === 'ready' ? state.view : null;
    // The public card counts WhatsApp and phone; the detailed one every kind (HOS-3231).
    const detailedCopy: PublicStatsCopy = {
        ...copy,
        cards: {
            ...copy.cards,
            contactClicks: {
                title: copy.cards.contactClicks?.title ?? '',
                help: detail.contactClicksHelp
            }
        }
    };
    const note = view
        ? resolveTrackingModeNote({
              history: view.trackingModeHistory,
              from: view.from,
              to: view.to
          })
        : null;
    const draftValid =
        draft.from !== '' &&
        draft.to !== '' &&
        draft.from <= draft.to &&
        draft.to <= session.today &&
        spanDays(draft) <= PUBLIC_STATS_DETAIL_MAX_DAYS;

    return (
        <div className={styles.root}>
            <p
                className={styles.notice}
                data-testid="detail-banner"
            >
                <strong>{fill(detail.banner, { label: session.label })}</strong>{' '}
                {fill(detail.expires, {
                    date: formatStatDate({ date: session.expiresAt.slice(0, 10), locale })
                })}{' '}
                {detail.exactNote}
            </p>
            <fieldset
                className={styles.filters}
                aria-label={String(copy.filtersLabel)}
            >
                <label className={styles.field}>
                    {detail.presetLabel}
                    <select
                        className={styles.select}
                        data-testid="detail-preset"
                        value=""
                        onChange={(event) => {
                            const picked = session.ranges.find((r) => r.key === event.target.value);
                            if (!picked) return;
                            setDraft({ from: picked.from, to: picked.to });
                            setWindowSel({ from: picked.from, to: picked.to });
                        }}
                    >
                        <option value="">{detail.customRange}</option>
                        {session.ranges.map((r) => (
                            <option
                                key={r.key}
                                value={r.key}
                            >
                                {copy.ranges[r.key]}
                            </option>
                        ))}
                    </select>
                </label>
                <label className={styles.field}>
                    {detail.fromLabel}
                    <input
                        className={styles.select}
                        type="date"
                        data-testid="detail-from"
                        value={draft.from}
                        max={session.today}
                        onChange={(event) => setDraft({ ...draft, from: event.target.value })}
                    />
                </label>
                <label className={styles.field}>
                    {detail.toLabel}
                    <input
                        className={styles.select}
                        type="date"
                        data-testid="detail-to"
                        value={draft.to}
                        max={session.today}
                        onChange={(event) => setDraft({ ...draft, to: event.target.value })}
                    />
                </label>
                <button
                    type="button"
                    className={styles.button}
                    data-testid="detail-apply"
                    disabled={!draftValid}
                    onClick={() => setWindowSel(draft)}
                >
                    {detail.apply}
                </button>
                <label className={styles.field}>
                    {String(copy.verticalLabel)}
                    <select
                        className={styles.select}
                        value={scope}
                        data-testid="stats-vertical"
                        onChange={(event) => setScope(event.target.value as PublicStatsScope)}
                    >
                        {PUBLIC_STATS_SCOPES.map((key) => (
                            <option
                                key={key}
                                value={key}
                            >
                                {copy.verticals[key]}
                            </option>
                        ))}
                    </select>
                </label>
            </fieldset>

            {state.status === 'loading' && (
                <p
                    className={styles.state}
                    role="status"
                >
                    {detail.loadingDetail}
                </p>
            )}
            {state.status === 'error' && (
                <div
                    className={styles.state}
                    role="alert"
                >
                    <p>{detail.queryError}</p>
                    <button
                        type="button"
                        className={styles.button}
                        onClick={() => setAttempt((n) => n + 1)}
                    >
                        {String(copy.retry)}
                    </button>
                </div>
            )}
            {view && (
                <>
                    <p
                        className={styles.meta}
                        data-testid="stats-meta"
                    >
                        <span>
                            {fill(String(copy.period), {
                                from: formatStatDate({ date: view.from, locale }),
                                to: formatStatDate({ date: view.to, locale })
                            })}
                        </span>
                        <span>{copy.verticals[view.scope]}</span>
                    </p>
                    {view.degraded && (
                        <p
                            className={styles.notice}
                            data-testid="detail-degraded"
                        >
                            {detail.degraded}
                        </p>
                    )}
                    <StatsScopeView
                        scope={view.metrics}
                        vertical={view.scope}
                        copy={detailedCopy}
                        locale={locale}
                        note={note}
                        emptyText={String(copy.emptyScope)}
                    />
                    <div className={styles.actions}>
                        <button
                            type="button"
                            className={styles.button}
                            data-testid="stats-print-button"
                            onClick={() => window.print()}
                        >
                            {String(copy.print)}
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
