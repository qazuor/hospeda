import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWhatsAppWebhookRoutes } from '../../../src/routes/webhooks/whatsapp';
import { env } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import {
    createWhatsAppSignedBodyHandler,
    type IngestDeps
} from '../../../src/whatsapp/channel/ingest';
import {
    createProcessInboundDispatch,
    type ProcessInboundResult
} from '../../../src/whatsapp/processing/inbound-processor';

/**
 * HOS-2185 T-025: processing runs fire-and-forget after the webhook answers
 * (spec 6.3 step 4, AC-4: the 200 goes out before the model is called).
 * Models are in-memory fakes; the processor is a deliberately slow stand-in.
 */

const mockEnv = new Proxy({} as Record<string, unknown>, {
    get: (_t, key) => (env as unknown as Record<string | symbol, unknown>)[key],
    set: (_t, key, value) => {
        (env as unknown as Record<string | symbol, unknown>)[key] = value;
        return true;
    }
});

const sign = (body: string): string =>
    `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;

const envelope = (wamids: readonly string[]) =>
    JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
            {
                id: 'waba-1',
                changes: [
                    {
                        field: 'messages',
                        value: {
                            messaging_product: 'whatsapp',
                            messages: wamids.map((id) => ({
                                from: '5493442123456',
                                id,
                                timestamp: '1764936000',
                                type: 'text',
                                text: { body: 'hola' }
                            }))
                        }
                    }
                ]
            }
        ]
    });

/** In-memory ports: one id per distinct wamid, redeliveries insert nothing. */
const fakeDeps = (): IngestDeps => {
    const seen = new Map<string, string>();
    return {
        inbound: {
            async insertIfNew(args) {
                if (seen.has(args.wamid)) return { inserted: false, row: null };
                const id = `in-${seen.size + 1}`;
                seen.set(args.wamid, id);
                return { inserted: true, row: { id } as never };
            }
        },
        outbound: { updateStatusByWamid: async () => null },
        pricing: { recordStatus: async () => undefined }
    };
};

/** A promise the test resolves by hand. */
const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
        resolve = res;
    });
    return { promise, resolve };
};

describe('WhatsApp webhook: fire-and-forget processing (T-025)', () => {
    beforeEach(() => {
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
        mockEnv.HOSPEDA_WHATSAPP_APP_SECRET = 'app-secret';
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const mount = (
        process: (args: { readonly inboundId: string }) => Promise<ProcessInboundResult>
    ) => {
        const dispatch = createProcessInboundDispatch({ process });
        const app = createWhatsAppWebhookRoutes({
            onSignedBody: createWhatsAppSignedBodyHandler({ deps: fakeDeps(), dispatch })
        });
        const post = (body: string) =>
            app.request('http://localhost/', {
                method: 'POST',
                body,
                headers: { 'x-hub-signature-256': sign(body) }
            });
        return { post };
    };

    it('answers 200 while the processor is still running, then lets it finish (AC-4)', async () => {
        // Arrange
        const gate = deferred();
        const events: string[] = [];
        const process = vi.fn(async () => {
            events.push('processor:start');
            await gate.promise;
            events.push('processor:end');
            return { outcome: 'done' as const };
        });
        const { post } = mount(process);

        // Act
        const res = await post(envelope(['wamid.A']));
        events.push('response:resolved');

        // Assert: the response is already out and the processor has not finished
        expect(res.status).toBe(200);
        expect(events).not.toContain('processor:end');
        expect(events.indexOf('response:resolved')).toBeGreaterThan(-1);

        gate.resolve();
        await vi.waitFor(() => expect(events).toContain('processor:end'));
        expect(events.indexOf('response:resolved')).toBeLessThan(events.indexOf('processor:end'));
        expect(process).toHaveBeenCalledWith({ inboundId: 'in-1' });
    });

    it('logs a rejecting processor and still answers 200', async () => {
        // Arrange
        const errorLog = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);
        const process = vi.fn(async () => {
            throw new Error('model exploded');
        });
        const { post } = mount(process);

        // Act
        const res = await post(envelope(['wamid.A']));

        // Assert
        expect(res.status).toBe(200);
        await vi.waitFor(() =>
            expect(errorLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: 'WhatsApp inbound dispatch item failed',
                    inboundId: 'in-1',
                    error: 'model exploded'
                })
            )
        );
    });

    it('logs a rejecting dispatch seam and still answers 200', async () => {
        // Arrange
        const errorLog = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);
        const app = createWhatsAppWebhookRoutes({
            onSignedBody: createWhatsAppSignedBodyHandler({
                deps: fakeDeps(),
                dispatch: async () => {
                    throw new Error('seam down');
                }
            })
        });
        const body = envelope(['wamid.A']);

        // Act
        const res = await app.request('http://localhost/', {
            method: 'POST',
            body,
            headers: { 'x-hub-signature-256': sign(body) }
        });

        // Assert
        expect(res.status).toBe(200);
        await vi.waitFor(() =>
            expect(errorLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: 'WhatsApp inbound dispatch failed',
                    inboundIds: ['in-1'],
                    error: 'seam down'
                })
            )
        );
    });

    it('schedules nothing for a duplicate wamid', async () => {
        // Arrange
        const process = vi.fn(async () => ({ outcome: 'done' as const }));
        const { post } = mount(process);
        const body = envelope(['wamid.A']);

        // Act
        await post(body);
        await vi.waitFor(() => expect(process).toHaveBeenCalledTimes(1));
        const second = await post(body);
        await new Promise((resolve) => setTimeout(resolve, 10));

        // Assert
        expect(second.status).toBe(200);
        expect(process).toHaveBeenCalledTimes(1);
    });

    it('processes the rows of one delivery in order, one after the other', async () => {
        // Arrange
        const first = deferred();
        const events: string[] = [];
        const process = vi.fn(async ({ inboundId }: { inboundId: string }) => {
            events.push(`start:${inboundId}`);
            if (inboundId === 'in-1') await first.promise;
            events.push(`end:${inboundId}`);
            return { outcome: 'done' as const };
        });
        const { post } = mount(process);

        // Act
        const res = await post(envelope(['wamid.A', 'wamid.B']));
        await vi.waitFor(() => expect(events).toContain('start:in-1'));

        // Assert: row 2 waits for row 1
        expect(res.status).toBe(200);
        expect(events).not.toContain('start:in-2');
        first.resolve();
        await vi.waitFor(() => expect(events).toContain('end:in-2'));
        expect(events).toEqual(['start:in-1', 'end:in-1', 'start:in-2', 'end:in-2']);
    });
});
