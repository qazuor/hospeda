/**
 * @file PublicStatsAccessGate.client.tsx
 * @description Entry island of `/{lang}/estadisticas/` (HOS-3217 F2). Decides, on the
 * client only, whether the page shows the public view or the detailed mode of a
 * personal link. The server render is identical for everybody (session-blind): it
 * is the public dashboard held in its loading state.
 *
 * The link is `/{lang}/estadisticas/#acceso=<token>`. A fragment never reaches the
 * server, the CDN or a Referer, so the token stays out of access logs. An inline
 * script in the page head strips it synchronously and leaves it in a global; this
 * island takes it from there (or from the hash itself if that script did not run)
 * as its very first effect, BEFORE any request, then `POST /session` with the token
 * in the body. The token is not stored anywhere: reloading the tab needs the link.
 *
 * An unknown, expired or revoked token (404) falls back to the public view with a
 * neutral notice.
 */

import {
    type PublicStatsAccessSessionResponse,
    PublicStatsAccessSessionResponseSchema
} from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';
import { type DetailCopy, DetailedStatsDashboard } from './DetailedStatsDashboard.client';
import {
    PublicStatsDashboard,
    type PublicStatsDashboardProps
} from './PublicStatsDashboard.client';
import styles from './PublicStatsDashboard.module.css';

/** Fragment parameter that carries the personal token: `#acceso=<token>`. */
export const ACCESS_PARAM = 'acceso';
/**
 * Global the inline script in the page head leaves the token in. Read once and
 * deleted. Not a storage: a reload of the tab needs the link again, on purpose.
 */
export const ACCESS_HANDOFF_KEY = '__hospedaStatsAccess';

/** Ids of the server-rendered texts that say the figures are rounded (see the page). */
export const LEDE_ELEMENT_ID = 'stats-lede';
export const FOOTER_NOTE_ELEMENT_ID = 'stats-footer-note';

/** Props of {@link PublicStatsAccessGate}. */
export interface PublicStatsAccessGateProps extends Omit<PublicStatsDashboardProps, 'paused'> {
    readonly detail: DetailCopy & { readonly invalid: string; readonly sessionError: string };
}

type Phase =
    | { readonly kind: 'pending' }
    | { readonly kind: 'public'; readonly invalid: boolean }
    | { readonly kind: 'retry'; readonly token: string }
    | {
          readonly kind: 'detail';
          readonly token: string;
          readonly session: PublicStatsAccessSessionResponse;
      };

/**
 * Takes the token out of the address bar, once. The inline script in the page
 * head normally did it already and left the token in {@link ACCESS_HANDOFF_KEY};
 * this is the fallback for when that script did not run, and it strips the
 * fragment itself, keeping any other fragment params. Only the fragment form is
 * accepted: a `?acceso=` query is NOT a link (the server would have logged it).
 *
 * @returns The token, or null when there is none
 */
export function takeAccessToken(): string | null {
    // TYPE-WORKAROUND: the head script adds an ad hoc global that `Window` does not declare.
    const globals = window as unknown as Record<string, unknown>;
    const handed = globals[ACCESS_HANDOFF_KEY];
    if (typeof handed === 'string') {
        delete globals[ACCESS_HANDOFF_KEY];
        return handed === '' ? null : handed;
    }
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const fromHash = params.get(ACCESS_PARAM);
    if (fromHash === null) return null;
    params.delete(ACCESS_PARAM);
    const rest = params.toString();
    const { pathname, search } = window.location;
    window.history.replaceState(null, '', `${pathname}${search}${rest ? `#${rest}` : ''}`);
    return fromHash === '' ? null : fromHash;
}

/** The page body: public view, or the detailed mode when a valid link is present. */
export function PublicStatsAccessGate({ detail, ...dashboard }: PublicStatsAccessGateProps) {
    const { apiUrl } = dashboard;
    const [phase, setPhase] = useState<Phase>({ kind: 'pending' });
    const [attempt, setAttempt] = useState(0);
    const [token, setToken] = useState<string | null | undefined>(undefined);

    // First effect: strip the token from the URL, before any request.
    useEffect(() => {
        setToken(takeAccessToken());
    }, []);

    // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry trigger, not a value the effect reads.
    useEffect(() => {
        if (token === undefined) return;
        if (token === null) {
            setPhase({ kind: 'public', invalid: false });
            return;
        }
        const controller = new AbortController();
        setPhase({ kind: 'pending' });
        (async () => {
            try {
                const response = await fetch(`${apiUrl}/api/v1/public/stats-access/session`, {
                    method: 'POST',
                    credentials: 'omit',
                    referrerPolicy: 'no-referrer',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ token }),
                    signal: controller.signal
                });
                if (response.status === 404) {
                    setPhase({ kind: 'public', invalid: true });
                    return;
                }
                if (!response.ok) throw new Error(String(response.status));
                const body = (await response.json()) as { data?: unknown };
                const parsed = PublicStatsAccessSessionResponseSchema.safeParse(body.data);
                if (!parsed.success) throw new Error('shape');
                setPhase({ kind: 'detail', token, session: parsed.data });
            } catch {
                if (!controller.signal.aborted) setPhase({ kind: 'retry', token });
            }
        })();
        return () => controller.abort();
    }, [apiUrl, token, attempt]);

    // The intro and footer note are rendered by the (cacheable, session-blind) page and say the
    // figures are rounded. The detailed mode shows exact figures, so while it is open those two
    // texts are swapped for their exact-figures wording and put back when it closes.
    const inDetail = phase.kind === 'detail';
    const { lede: detailLede, footerNote: detailFooterNote } = detail;
    useEffect(() => {
        if (!inDetail) return;
        const swaps: [string, string][] = [
            [LEDE_ELEMENT_ID, detailLede],
            [FOOTER_NOTE_ELEMENT_ID, detailFooterNote]
        ];
        const restore = swaps.flatMap(([id, text]) => {
            const element = document.getElementById(id);
            if (element === null) return [];
            const original = element.textContent;
            element.textContent = text;
            return [
                () => {
                    element.textContent = original;
                }
            ];
        });
        return () => {
            for (const undo of restore) undo();
        };
    }, [inDetail, detailLede, detailFooterNote]);

    // The link stopped working while the page was open: back to the public view.
    const onInvalid = useCallback(() => setPhase({ kind: 'public', invalid: true }), []);

    if (phase.kind === 'detail') {
        return (
            <DetailedStatsDashboard
                locale={dashboard.locale}
                copy={dashboard.copy}
                detail={detail}
                apiUrl={apiUrl}
                token={phase.token}
                session={phase.session}
                onInvalid={onInvalid}
            />
        );
    }
    if (phase.kind === 'retry') {
        return (
            <div
                className={styles.state}
                role="alert"
            >
                <p>{detail.sessionError}</p>
                <button
                    type="button"
                    className={styles.button}
                    onClick={() => setAttempt((n) => n + 1)}
                >
                    {String(dashboard.copy.retry)}
                </button>
            </div>
        );
    }
    return (
        <>
            {phase.kind === 'public' && phase.invalid && (
                <p
                    className={styles.notice}
                    role="status"
                    data-testid="detail-invalid"
                >
                    {detail.invalid}
                </p>
            )}
            <PublicStatsDashboard
                {...dashboard}
                paused={phase.kind === 'pending'}
            />
        </>
    );
}
