/**
 * The addresses Session Replay sends apart from the recorded page are clean
 * (HOS-3918).
 */

import type { Event } from '@sentry/react';
import { describe, expect, it } from 'vitest';
import { sanitizeReplayEvent, sanitizeReplayFrame } from '../../../src/lib/sentry/sanitize-replay';

const PAGE = 'https://admin.example.com/access/users/ana-perez?token=tok3n';
const API_URL = 'https://api.example.com/api/v1/admin/users/ana-perez?search=ana';

const frameOf = (tag: string, payload: unknown) =>
    ({ type: 5, timestamp: 1, data: { tag, payload } }) as unknown as Parameters<
        typeof sanitizeReplayFrame
    >[0];

const payloadOf = (tag: string, payload: unknown) =>
    (sanitizeReplayFrame(frameOf(tag, payload))?.data as { payload?: unknown } | undefined)
        ?.payload;

describe('sanitizeReplayFrame', () => {
    it('keeps the route and the measures of a request', () => {
        expect(
            payloadOf('performanceSpan', {
                op: 'resource.fetch',
                description: API_URL,
                startTimestamp: 1,
                endTimestamp: 2,
                data: {
                    method: 'GET',
                    statusCode: 200,
                    request: { body: 'ana' },
                    previous: PAGE
                }
            })
        ).toEqual({
            op: 'resource.fetch',
            description: '/api/v1/admin/users/:x',
            startTimestamp: 1,
            endTimestamp: 2,
            data: { method: 'GET', statusCode: 200, previous: '/access/users/:x' }
        });
    });

    it('keeps only the category of a click and drops the console', () => {
        expect(
            payloadOf('breadcrumb', {
                category: 'ui.click',
                message: 'button[title="Ana"]',
                data: { node: { textContent: 'Ana' } }
            })
        ).toEqual({ category: 'ui.click' });
        expect(
            sanitizeReplayFrame(frameOf('breadcrumb', { category: 'console', message: 'Ana' }))
        ).toBeNull();
    });

    it('keeps the settings of the recorder and drops a frame it does not know', () => {
        const options = frameOf('options', { maskAllText: true });

        expect(sanitizeReplayFrame(options)).toBe(options);
        expect(sanitizeReplayFrame(frameOf('new', { text: 'Ana' }))).toBeNull();
    });
});

describe('sanitizeReplayEvent', () => {
    it('replaces the addresses of a replay by their routes', () => {
        const event = {
            type: 'replay_event',
            replay_id: 'r1',
            urls: [PAGE],
            transaction: '/access/users/ana-perez',
            request: { url: PAGE, headers: { Referer: PAGE, 'User-Agent': 'Firefox' } },
            user: { id: 'user-1', username: 'Ana Perez' }
        } as unknown as Event;

        expect(sanitizeReplayEvent(event)).toEqual({
            type: 'replay_event',
            replay_id: 'r1',
            urls: ['/access/users/:x'],
            transaction: '/access/users/:x',
            request: {
                url: '/access/users/:x',
                headers: { Referer: '/access/users/:x', 'User-Agent': 'Firefox' }
            },
            user: { id: 'user-1' }
        });
    });

    it('leaves any other event to `beforeSend`', () => {
        const event: Event = { message: 'x' };

        expect(sanitizeReplayEvent(event)).toBe(event);
    });
});
