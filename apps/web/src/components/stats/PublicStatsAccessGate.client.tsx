/**
 * @file PublicStatsAccessGate.client.tsx
 * @description Entry island of `/{lang}/estadisticas/` (HOS-3217 F2). Decides, on the
 * client only, whether the page shows the public view or the detailed mode of a
 * personal link. The server render is identical for everybody (session-blind): it
 * is the public dashboard held in its loading state.
 *
 * Token handling, in this order, as the very first effect:
 * 1. read `?acceso=` and REMOVE it from the address bar (`history.replaceState`),
 *    keeping the other params;
 * 2. keep it in `sessionStorage` (this tab only) so a reload still works;
 * 3. only then `POST /session` with the token in the body.
 *
 * An unknown, expired or revoked token (404) falls back to the public view with a
 * neutral notice and forgets the token.
 */

import {
    type PublicStatsAccessSessionResponse,
    PublicStatsAccessSessionResponseSchema
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import { type DetailCopy, DetailedStatsDashboard } from './DetailedStatsDashboard.client';
import {
    PublicStatsDashboard,
    type PublicStatsDashboardProps
} from './PublicStatsDashboard.client';
import styles from './PublicStatsDashboard.module.css';

/** Query parameter that carries the personal token. */
export const ACCESS_PARAM = 'acceso';
/** `sessionStorage` key of the token (this tab only). */
export const ACCESS_STORAGE_KEY = 'hospeda:stats-access';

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

function readStored(): string | null {
    try {
        return window.sessionStorage.getItem(ACCESS_STORAGE_KEY);
    } catch {
        return null;
    }
}

function writeStored(token: string | null): void {
    try {
        if (token === null) window.sessionStorage.removeItem(ACCESS_STORAGE_KEY);
        else window.sessionStorage.setItem(ACCESS_STORAGE_KEY, token);
    } catch {
        // Storage can be blocked; the link then works until the tab reloads.
    }
}

/**
 * Takes the token out of the address bar before anything else can read it.
 *
 * @returns The token from the URL, else the one kept for this tab, else null
 */
export function takeAccessToken(): string | null {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get(ACCESS_PARAM);
    if (fromUrl !== null) {
        url.searchParams.delete(ACCESS_PARAM);
        const search = url.searchParams.toString();
        window.history.replaceState(null, '', `${url.pathname}${search ? `?${search}` : ''}`);
        if (fromUrl !== '') writeStored(fromUrl);
    }
    return fromUrl !== null && fromUrl !== '' ? fromUrl : readStored();
}

/** The page body: public view, or the detailed mode when a valid link is present. */
export function PublicStatsAccessGate({ detail, ...dashboard }: PublicStatsAccessGateProps) {
    const { apiUrl } = dashboard;
    const [phase, setPhase] = useState<Phase>({ kind: 'pending' });
    const [attempt, setAttempt] = useState(0);
    const [token, setToken] = useState<string | null | undefined>(undefined);

    // First effect: strip the token from the URL, before any request.
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs once on mount.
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
                    writeStored(null);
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

    if (phase.kind === 'detail') {
        return (
            <DetailedStatsDashboard
                locale={dashboard.locale}
                copy={dashboard.copy}
                detail={detail}
                apiUrl={apiUrl}
                token={phase.token}
                session={phase.session}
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
