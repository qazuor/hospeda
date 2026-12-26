/**
 * Cleans what Session Replay sends besides the recorded page (HOS-3918).
 *
 * The page itself is recorded with every text masked and every image blocked. The
 * addresses travel apart: in the frames the integration adds (breadcrumbs, requests
 * and navigation) and in the `replay_event` that describes the replay.
 *
 * Not covered: the events of the DOM recorder itself, which hold the page address
 * and the links. The SDK does not let anybody change those.
 */

import type { Breadcrumb, Event, replayIntegration } from '@sentry/react';
import { sanitizeBreadcrumb, sanitizeRequest, toRouteTemplate } from './sanitize-event';

type RecordingCallback = NonNullable<
    NonNullable<Parameters<typeof replayIntegration>[0]>['beforeAddRecordingEvent']
>;
type RecordingFrame = Parameters<RecordingCallback>[0];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

/** Measures of a request or a page load; anything else could be text. */
const numbersOf = (data: unknown): Record<string, unknown> => {
    if (!isRecord(data)) return {};
    return Object.fromEntries(
        Object.entries(data).filter(
            ([key, value]) =>
                typeof value === 'number' || (key === 'method' && typeof value === 'string')
        )
    );
};

/**
 * Cleans a frame the replay integration adds. A frame it does not know is dropped.
 *
 * @param frame - The frame as `beforeAddRecordingEvent` receives it.
 * @returns The clean frame, or `null` to drop it.
 */
export function sanitizeReplayFrame(frame: RecordingFrame): RecordingFrame | null {
    const { tag, payload } = frame.data as { readonly tag?: string; readonly payload?: unknown };
    if (tag === 'options') return frame;
    if (!isRecord(payload)) return null;

    let clean: Record<string, unknown> | null = null;
    if (tag === 'breadcrumb') {
        const breadcrumb = sanitizeBreadcrumb(payload as Breadcrumb);
        clean = breadcrumb && { ...breadcrumb };
    } else if (tag === 'performanceSpan') {
        const { op, startTimestamp, endTimestamp, description, data } = payload;
        const previous = isRecord(data) ? data.previous : undefined;
        clean = {
            op,
            startTimestamp,
            endTimestamp,
            description:
                typeof description === 'string' && description.includes('/')
                    ? toRouteTemplate(description)
                    : op,
            data: {
                ...numbersOf(data),
                ...(typeof previous === 'string' ? { previous: toRouteTemplate(previous) } : {})
            }
        };
    }
    if (!clean) return null;
    // Same tag and same shape: only the values of the payload changed.
    return Object.assign({}, frame, { data: { ...frame.data, payload: clean } });
}

/**
 * Event processor for the `replay_event`, which `beforeSend` never sees. Any other
 * event passes untouched.
 *
 * @param event - The event being sent.
 * @returns The same event, with routes instead of addresses when it is a replay.
 */
export function sanitizeReplayEvent(event: Event): Event {
    if ((event.type as string | undefined) !== 'replay_event') return event;
    const { breadcrumbs: _breadcrumbs, extra: _extra, ...rest } = event;
    const { urls } = event as { readonly urls?: readonly unknown[] };
    return {
        ...rest,
        // The headers stay: the browser of the replay comes from `User-Agent`.
        ...(event.request ? { request: sanitizeRequest(event.request) } : {}),
        ...(event.user ? { user: { id: event.user.id } } : {}),
        ...(event.transaction ? { transaction: toRouteTemplate(event.transaction) } : {}),
        ...(Array.isArray(urls) ? { urls: urls.map((url) => toRouteTemplate(String(url))) } : {})
    } as Event;
}
