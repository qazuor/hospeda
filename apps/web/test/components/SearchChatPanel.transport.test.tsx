/**
 * @file SearchChatPanel.transport.test.tsx
 * @description AC-4.3 end to end over the REAL transport (HOS-2674).
 *
 * The API refuses a search over the monthly quota BEFORE streaming: the answer is
 * an HTTP 403 with a JSON body, not an SSE `error` frame. Only `fetch` is mocked
 * here; the stream function, the hook and the panel are real, so a transport that
 * drops `error.code` makes the panel show the raw English API message.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthSnapshot } from '../helpers/auth-session';

const mockGetMine = vi.fn();
const mockPlans = vi.fn();

vi.mock('@/lib/api/endpoints-protected-ai-usage', () => ({
    aiUsageApi: { getMine: (...args: unknown[]) => mockGetMine(...args) }
}));
vi.mock('@/lib/billing/fetch-plans', () => ({ fetchPublicPlans: () => mockPlans() }));
vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => buildAuthSnapshot({ isAuthenticated: true }),
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

import { SearchChatPanel } from '../../src/components/ai-search/SearchChatPanel.client';
import { streamSearchChat } from '../../src/lib/api/search-chat-stream';

const PERIOD = {
    startsAt: '2026-11-01T03:00:00.000Z',
    resetsAt: '2026-12-01T03:00:00.000Z',
    timeZone: 'America/Argentina/Buenos_Aires'
} as const;

const limitReachedResponse = (): Response =>
    new Response(
        JSON.stringify({
            error: {
                code: 'LIMIT_REACHED',
                message: 'Limit reached',
                details: { limitKey: 'max_ai_search_per_month' }
            }
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
    );

describe('AI search 403 LIMIT_REACHED over the real transport (AC-4.3)', () => {
    beforeEach(() => {
        mockGetMine.mockResolvedValue({
            ok: true,
            data: {
                period: PERIOD,
                tourist: {
                    chat: { kind: 'unlimited', used: 0 },
                    search: { kind: 'metered', used: 1, limit: 20, remaining: 19 }
                }
            }
        });
        mockPlans.mockResolvedValue({ ok: true, plans: [] });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(limitReachedResponse()));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('should deliver the error code through streamSearchChat', async () => {
        // Arrange
        const events: unknown[] = [];

        // Act
        await streamSearchChat({
            apiUrl: 'http://localhost:3001',
            messages: [{ role: 'user', content: 'hola' }],
            conversationId: null,
            onEvent: (e) => events.push(e)
        });

        // Assert
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ code: 'LIMIT_REACHED', status: 403 });
    });

    it('should render the translated at-limit text and never the raw message', async () => {
        // Arrange
        render(
            <SearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/alojamientos/"
            />
        );
        const input = await screen.findByLabelText('Mensaje');

        // Act
        fireEvent.change(input, { target: { value: 'cabaña para 4' } });
        fireEvent.submit(input.closest('form') as HTMLFormElement);

        // Assert
        const banner = await screen.findByTestId('ai-search-error');
        await waitFor(() =>
            expect(banner.textContent).toContain(
                'Usaste tus 20 búsquedas con IA de este mes. Se renuevan el 1 de diciembre.'
            )
        );
        expect(screen.queryByText('Limit reached')).toBeNull();
    });
});
