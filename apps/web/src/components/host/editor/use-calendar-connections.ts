/**
 * @file use-calendar-connections.ts
 * @description The connections of `CalendarSyncPanel.client.tsx` and what can be done with them:
 * connect, sync and disconnect, each provider on its own.
 *
 * With a `unit` it works on that unit of a complex or hotel (HOS-55), and a request without an
 * answer is settled by reading the connections again before anything is said.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    accommodationCalendarSyncApi,
    type CalendarProviderConnectionStatus,
    type CalendarProviderToken
} from '@/lib/api/endpoints-protected';
import {
    type CalendarSyncClient,
    createUnitCalendarSyncApi
} from '@/lib/api/unit-calendar-endpoints';
import { translateApiError } from '@/lib/api-errors';
import type { TranslationFn } from '@/lib/i18n';
import { webLogger } from '@/lib/logger';
import type { ProviderRowBusy } from './CalendarProviderRow.client';
import { type CalendarPanelUnit, describeCalendarClash } from './calendar-panel-unit';
import { mayHaveHappened } from './units/unit-write-outcome';

const ROOT = 'host.properties.editor.calendarSync';
const UNIT_ROOT = 'accommodation-units.editor.calendar.connections';

/** The connections by provider. One that was never made is not there. */
export type CalendarConnections = Partial<
    Record<OccupancySourceEnum, CalendarProviderConnectionStatus>
>;

/** What a row is doing and what its last action left to say. */
export interface ProviderRowState {
    readonly busy: ProviderRowBusy;
    readonly error: string | null;
    /** A result that is not an error. */
    readonly info: { readonly kind: 'success' | 'info'; readonly message: string } | null;
}

const IDLE: ProviderRowState = { busy: null, error: null, info: null };

/** Maps an internal `OccupancySourceEnum` provider to the public API token. */
const PROVIDER_TOKEN: Record<OccupancySourceEnum, CalendarProviderToken> = {
    [OccupancySourceEnum.GOOGLE_CALENDAR]: 'google',
    [OccupancySourceEnum.AIRBNB]: 'airbnb',
    [OccupancySourceEnum.BOOKING]: 'booking',
    [OccupancySourceEnum.OTHER]: 'other',
    [OccupancySourceEnum.MANUAL]: 'google' // never dispatched — MANUAL has no connection row
};

/** What {@link useCalendarConnections} returns. */
export interface UseCalendarConnectionsResult {
    readonly connections: CalendarConnections;
    /** The connections of a unit could not be read: nothing is said about them. */
    readonly hasStatusError: boolean;
    readonly rowOf: (provider: OccupancySourceEnum) => ProviderRowState;
    /** Reads the connections again. `null` when it fails. */
    readonly refreshStatus: () => Promise<CalendarConnections | null>;
    /** Goes to Google to ask for the permission. */
    readonly connectGoogle: () => Promise<void>;
    /** Resolves to whether the address was saved. */
    readonly connectIcal: (input: {
        readonly provider: OccupancySourceEnum;
        readonly feedUrl: string;
    }) => Promise<boolean>;
    readonly sync: (provider: OccupancySourceEnum) => Promise<void>;
    readonly disconnect: (input: {
        readonly provider: OccupancySourceEnum;
        /** Only for a unit: also removes the dates that came from it, from today on. */
        readonly purgeFuture?: boolean;
    }) => Promise<void>;
}

/**
 * Holds the connections of a listing or of a unit.
 *
 * @param input.accommodationId - The listing
 * @param input.unit - The unit, when the panel is about one
 * @param input.t - Translations of the page, with a stable identity
 * @param input.onSynced - The occupied dates may have changed
 */
export function useCalendarConnections({
    accommodationId,
    unit,
    t,
    onSynced
}: {
    readonly accommodationId: string;
    readonly unit?: CalendarPanelUnit;
    readonly t: TranslationFn;
    readonly onSynced?: () => void;
}): UseCalendarConnectionsResult {
    const unitId = unit?.id;
    const client = useMemo<CalendarSyncClient>(
        () =>
            unitId === undefined
                ? accommodationCalendarSyncApi
                : createUnitCalendarSyncApi({ unitId }),
        [unitId]
    );
    const [connections, setConnections] = useState<CalendarConnections>({});
    const [hasStatusError, setHasStatusError] = useState(false);
    const [rows, setRows] = useState<Partial<Record<OccupancySourceEnum, ProviderRowState>>>({});
    /** Only the last status asked for is shown. */
    const readRef = useRef(0);
    /** State is late for two clicks in a row. */
    const inFlightRef = useRef(new Set<OccupancySourceEnum>());
    const isMountedRef = useRef(true);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    const refreshStatus = useCallback(async () => {
        readRef.current += 1;
        const read = readRef.current;
        const result = await client.status({ id: accommodationId });
        const isLast = read === readRef.current;
        if (!result.ok) {
            webLogger.warn('[CalendarSyncPanel] status failed:', result.error);
            if (isLast && unitId === undefined) setConnections({});
            if (isLast) setHasStatusError(unitId !== undefined);
            return null;
        }
        const next: CalendarConnections = Object.fromEntries(
            result.data.connections.map((row) => [row.provider, row])
        );
        if (isLast) {
            setConnections(next);
            setHasStatusError(false);
        }
        return next;
    }, [accommodationId, client, unitId]);

    const patchRow = useCallback(
        (provider: OccupancySourceEnum, change: Partial<ProviderRowState>) =>
            setRows((prev) => ({
                ...prev,
                [provider]: { ...(prev[provider] ?? IDLE), ...change }
            })),
        []
    );

    /** Runs one action of a row at a time. `work` resolves to `'leaving'` when the page goes away. */
    const run = useCallback(
        async ({
            provider,
            busy,
            work
        }: {
            readonly provider: OccupancySourceEnum;
            readonly busy: ProviderRowBusy;
            readonly work: () => Promise<'leaving' | undefined>;
        }) => {
            if (inFlightRef.current.has(provider)) return;
            inFlightRef.current.add(provider);
            patchRow(provider, { busy, error: null, info: null });
            let outcome: 'leaving' | undefined;
            try {
                outcome = await work();
            } finally {
                if (outcome !== 'leaving') {
                    inFlightRef.current.delete(provider);
                    patchRow(provider, { busy: null });
                }
            }
        },
        [patchRow]
    );

    const connectGoogle = useCallback(() => {
        const provider = OccupancySourceEnum.GOOGLE_CALENDAR;
        return run({
            provider,
            busy: 'connecting',
            work: async () => {
                const returnTo =
                    typeof window === 'undefined' ? undefined : window.location.pathname;
                const result = await client.connectGoogle({
                    id: accommodationId,
                    ...(returnTo ? { returnTo } : {})
                });
                // The owner closed the panel meanwhile: do not take them away from the page.
                if (!isMountedRef.current) return undefined;
                if (result.ok && result.data.authorizeUrl) {
                    window.location.href = result.data.authorizeUrl;
                    return 'leaving';
                }
                webLogger.warn(
                    '[CalendarSyncPanel] connect failed:',
                    result.ok ? 'no url' : result.error
                );
                patchRow(provider, {
                    error: t(
                        `${ROOT}.connectErrorBanner`,
                        'No pudimos conectar tu Google Calendar. Probá de nuevo.'
                    )
                });
                return undefined;
            }
        });
    }, [accommodationId, client, patchRow, run, t]);

    const connectIcal = useCallback(
        async ({
            provider,
            feedUrl
        }: {
            readonly provider: OccupancySourceEnum;
            readonly feedUrl: string;
        }): Promise<boolean> => {
            const token = PROVIDER_TOKEN[provider];
            if (token === 'google') return false; // defensive — never called for Google
            let isSaved = false;
            await run({
                provider,
                busy: 'connecting',
                work: async () => {
                    const wasConnected = connections[provider]?.connected === true;
                    const result = await client.connectIcal({
                        id: accommodationId,
                        provider: token,
                        feedUrl
                    });
                    isSaved = result.ok;
                    if (result.ok) {
                        // The API ran the first sync as part of connecting: show it.
                        await refreshStatus();
                        onSynced?.();
                        return undefined;
                    }
                    if (unit && mayHaveHappened(result.error)) {
                        const now = (await refreshStatus())?.[provider];
                        // Over an old connection nothing tells which address it has: a later sync
                        // may be of the old one. Then the owner keeps what they pasted.
                        isSaved = now?.connected === true && !wasConnected;
                        if (!isSaved) patchRow(provider, { error: t(`${UNIT_ROOT}.unconfirmed`) });
                        onSynced?.();
                        return undefined;
                    }
                    const clash =
                        unit &&
                        describeCalendarClash({ error: result.error, unit, isGoogle: false, t });
                    patchRow(provider, {
                        error:
                            clash ??
                            translateApiError({
                                error: result.error,
                                t,
                                fallback: t(
                                    `${ROOT}.connectIcalError`,
                                    'No pudimos conectar ese calendario. Revisá la URL e intentá de nuevo.'
                                )
                            })
                    });
                    // The unit is not there any more: the page has to know.
                    if (unit && result.error.status === 404) onSynced?.();
                    return undefined;
                }
            });
            return isSaved;
        },
        [accommodationId, client, connections, onSynced, patchRow, refreshStatus, run, t, unit]
    );

    const sync = useCallback(
        (provider: OccupancySourceEnum) =>
            run({
                provider,
                busy: 'syncing',
                work: async () => {
                    const before = connections[provider];
                    const result = await client.sync({
                        id: accommodationId,
                        provider: PROVIDER_TOKEN[provider]
                    });
                    const done = {
                        kind: 'success',
                        message: t(
                            `${ROOT}.syncOk`,
                            'Sincronización completa. Actualizamos tus fechas ocupadas.'
                        )
                    } as const;
                    const failed = t(
                        `${ROOT}.syncError`,
                        'No pudimos sincronizar. Probá de nuevo en un rato.'
                    );
                    const isUncertain = !result.ok && unit && mayHaveHappened(result.error);
                    if (!result.ok) {
                        if (!isUncertain) patchRow(provider, { error: failed });
                    } else if (result.data.status === 'ok') {
                        patchRow(provider, { info: done });
                    } else if (result.data.status === 'error') {
                        const isTerminalGoogle =
                            provider === OccupancySourceEnum.GOOGLE_CALENDAR &&
                            result.data.kind === 'terminal';
                        patchRow(provider, {
                            error: isTerminalGoogle
                                ? t(
                                      `${ROOT}.syncReconnect`,
                                      'Se perdió el acceso a tu Google Calendar. Reconectá para seguir sincronizando.'
                                  )
                                : failed
                        });
                    } else {
                        patchRow(provider, {
                            info: {
                                kind: 'info',
                                message: t(
                                    `${ROOT}.syncSkipped`,
                                    'No hay una conexión activa para sincronizar.'
                                )
                            }
                        });
                    }
                    const now = (await refreshStatus())?.[provider];
                    if (isUncertain) {
                        const isDone =
                            now?.lastSyncStatus === 'OK' && now.lastSyncAt !== before?.lastSyncAt;
                        patchRow(provider, isDone ? { info: done } : { error: failed });
                    }
                    // Whatever the outcome, rows may have changed: refresh the grid.
                    onSynced?.();
                    return undefined;
                }
            }),
        [accommodationId, client, connections, onSynced, patchRow, refreshStatus, run, t, unit]
    );

    const disconnect = useCallback(
        ({
            provider,
            purgeFuture
        }: {
            readonly provider: OccupancySourceEnum;
            readonly purgeFuture?: boolean;
        }) =>
            run({
                provider,
                busy: 'disconnecting',
                work: async () => {
                    const result = await client.disconnect({
                        id: accommodationId,
                        provider: PROVIDER_TOKEN[provider],
                        ...(purgeFuture === undefined ? {} : { purgeFuture })
                    });
                    const isUncertain = !result.ok && unit && mayHaveHappened(result.error);
                    const now = isUncertain ? await refreshStatus() : null;
                    if (result.ok || (now && !now[provider]?.connected)) {
                        // HOS-1377: Google's grant is revoked server-side on disconnect.
                        // An iCal feed's credential is its secret export URL, which no
                        // provider lets us invalidate — only the host can rotate it, so
                        // tell them to.
                        const isGoogle = provider === OccupancySourceEnum.GOOGLE_CALENDAR;
                        const kept = isGoogle
                            ? t(
                                  `${ROOT}.disconnected`,
                                  'Desconectamos el calendario. Tus fechas ya sincronizadas quedan como están.'
                              )
                            : t(
                                  `${ROOT}.disconnectedIcalRotateLink`,
                                  'Desconectamos el calendario. Tus fechas ya sincronizadas quedan como están. Por seguridad, regenerá el link de exportación del calendario en el panel del proveedor: el link anterior sigue funcionando hasta que lo cambies.'
                              );
                        const message = purgeFuture
                            ? t(`${UNIT_ROOT}.disconnect.${isGoogle ? 'purged' : 'purgedLink'}`)
                            : kept;
                        patchRow(provider, { info: { kind: 'info', message } });
                    } else {
                        patchRow(provider, {
                            error: isUncertain
                                ? t(`${UNIT_ROOT}.disconnect.unconfirmed`)
                                : t(
                                      `${ROOT}.disconnectError`,
                                      'No pudimos desconectar. Probá de nuevo.'
                                  )
                        });
                    }
                    if (!isUncertain) await refreshStatus();
                    if (unit) onSynced?.();
                    return undefined;
                }
            }),
        [accommodationId, client, onSynced, patchRow, refreshStatus, run, t, unit]
    );

    return {
        connections,
        hasStatusError,
        rowOf: (provider) => rows[provider] ?? IDLE,
        refreshStatus,
        connectGoogle,
        connectIcal,
        sync,
        disconnect
    };
}
