import { describe, expect, it, vi } from 'vitest';
import {
    type OutboundSenderDeps,
    sendWhatsAppMessage,
    splitWhatsAppText
} from '../../../src/whatsapp/channel/outbound-sender';
import type {
    WhatsAppClient,
    WhatsAppSendResult
} from '../../../src/whatsapp/channel/whatsapp-client';

/**
 * HOS-2185 T-021: record-then-send, split, pacing, 24 h window (AC-12).
 * Models are in-memory fakes: the global @repo/db mock has no WhatsApp models.
 */

const NOW = new Date('2026-12-05T12:00:00Z');
const HOUR = 3_600_000;

interface OutRow {
    id: string;
    toPhone: string;
    kind: string;
    userId: string | null;
    inboundId: string | null;
    quotaKey: string | null;
    status: string;
    wamid: string | null;
}

const setup = (input?: {
    readonly receivedAt?: Date | null;
    readonly results?: readonly WhatsAppSendResult[];
}) => {
    const rows: OutRow[] = [];
    const sleeps: number[] = [];
    const results = [...(input?.results ?? [])];
    let counter = 0;
    const next = (): WhatsAppSendResult =>
        results.shift() ?? { ok: true, wamid: `wamid.out-${++counter}` };

    const client: WhatsAppClient = {
        sendText: vi.fn(async () => next()),
        sendReplyButtons: vi.fn(async () => next()),
        sendList: vi.fn(async () => next()),
        markAsRead: vi.fn(async () => ({ ok: true as const })),
        showTypingIndicator: vi.fn(async () => ({ ok: true as const })),
        sendReaction: vi.fn(async () => next()),
        removeReaction: vi.fn(async () => next())
    };
    const deps: OutboundSenderDeps = {
        outbound: {
            async create(args) {
                const row: OutRow = {
                    id: `row-${rows.length + 1}`,
                    toPhone: args.toPhone,
                    kind: args.kind,
                    userId: args.userId ?? null,
                    inboundId: args.inboundId ?? null,
                    quotaKey: args.quotaKey ?? null,
                    status: 'queued',
                    wamid: null
                };
                rows.push(row);
                return row as never;
            },
            async setSent(args) {
                const row = rows.find((r) => r.id === args.id);
                if (!row) return false;
                row.status = 'sent';
                row.wamid = args.wamid;
                return true;
            },
            async update(where, data) {
                const row = rows.find((r) => r.id === where.id);
                if (!row) return null;
                Object.assign(row, { status: (data as { status: string }).status });
                return row as never;
            }
        },
        inbound: {
            async findById() {
                const receivedAt = input?.receivedAt === undefined ? NOW : input.receivedAt;
                return receivedAt ? ({ receivedAt } as never) : null;
            }
        },
        client: () => client,
        sleep: async (ms) => {
            sleeps.push(ms);
        },
        now: () => NOW
    };
    return { deps, rows, sleeps, client };
};

const base = {
    userId: 'user-1',
    toE164: '+5493442123456',
    kind: 'reply' as const,
    inboundId: 'in-1'
};

describe('splitWhatsAppText', () => {
    it('keeps short text in one part', () => {
        expect(splitWhatsAppText({ text: 'hola', maxLength: 4096 })).toEqual(['hola']);
    });

    it('splits on a paragraph boundary when one fits', () => {
        const parts = splitWhatsAppText({
            text: `${'a'.repeat(30)}\n\n${'b'.repeat(30)}`,
            maxLength: 40
        });
        expect(parts).toEqual(['a'.repeat(30), 'b'.repeat(30)]);
    });

    it('falls back to a sentence boundary, then a hard cut', () => {
        expect(
            splitWhatsAppText({ text: 'Uno dos tres. Cuatro cinco seis.', maxLength: 20 })
        ).toEqual(['Uno dos tres.', 'Cuatro cinco seis.']);
        expect(splitWhatsAppText({ text: 'x'.repeat(25), maxLength: 10 })).toEqual([
            'x'.repeat(10),
            'x'.repeat(10),
            'x'.repeat(5)
        ]);
    });

    it('never produces a part over the limit', () => {
        const text = Array.from({ length: 400 }, (_, i) => `Frase número ${i}.`).join(' ');
        const parts = splitWhatsAppText({ text, maxLength: 500 });
        expect(parts.every((p) => p.length > 0 && p.length <= 500)).toBe(true);
    });
});

describe('sendWhatsAppMessage', () => {
    it('records one sent row with the right kind and returns the wamid', async () => {
        const { deps, rows, client } = setup();

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'Hola' },
            deps
        });

        expect(result.ok).toBe(true);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            kind: 'reply',
            toPhone: '+5493442123456',
            inboundId: 'in-1',
            status: 'sent',
            wamid: 'wamid.out-1'
        });
        expect(client.sendText).toHaveBeenCalledWith({ to: '5493442123456', body: 'Hola' });
    });

    it('HOS-2783: stores the quota key of a quota notice on every row, and none on a reply', async () => {
        const { deps, rows } = setup();
        const quotaKey = 'monthly@2026-12-01T03:00:00.000Z';

        await sendWhatsAppMessage({
            ...base,
            kind: 'quota_cut_off',
            content: { type: 'text', body: 'Llegaste al límite' },
            quotaKey,
            deps
        });
        await sendWhatsAppMessage({ ...base, content: { type: 'text', body: 'Hola' }, deps });

        expect(rows.map((row) => [row.kind, row.quotaKey])).toEqual([
            ['quota_cut_off', quotaKey],
            ['reply', null]
        ]);
    });

    it('sends buttons through sendReplyButtons', async () => {
        const { deps, rows, client } = setup();
        const buttons = [{ id: 'yes', title: 'Sí' }];

        const result = await sendWhatsAppMessage({
            ...base,
            kind: 'confirmation',
            content: { type: 'buttons', body: '¿Confirmás?', buttons },
            deps
        });

        expect(result.ok).toBe(true);
        expect(rows[0]?.kind).toBe('confirmation');
        expect(client.sendReplyButtons).toHaveBeenCalledWith({
            to: '5493442123456',
            body: '¿Confirmás?',
            buttons
        });
    });

    it('sends a list through sendList as one message (HOS-2971)', async () => {
        const { deps, rows, client } = setup();
        const list = {
            body: '¿En qué te ayudo?',
            buttonText: 'Ver temas',
            sectionTitle: 'Temas',
            rows: [{ id: 'wa_menu:cat:help', title: 'Ayuda', description: 'Dudas' }]
        };

        const result = await sendWhatsAppMessage({
            ...base,
            kind: 'reply',
            content: { type: 'list', ...list },
            deps
        });

        expect(result.ok).toBe(true);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.kind).toBe('reply');
        expect(client.sendList).toHaveBeenCalledWith(
            expect.objectContaining({ to: '5493442123456', ...list })
        );
        expect(client.sendText).not.toHaveBeenCalled();
    });

    it('refuses a list outside the 24 h window without calling the client (HOS-2971)', async () => {
        const { deps, client } = setup({ receivedAt: new Date('2020-01-01T00:00:00Z') });

        const result = await sendWhatsAppMessage({
            ...base,
            kind: 'reply',
            content: {
                type: 'list',
                body: 'b',
                buttonText: 'Ver',
                sectionTitle: 'S',
                rows: [{ id: 'r', title: 'R' }]
            },
            deps
        });

        expect(result).toMatchObject({ ok: false, error: { code: 'window_closed' } });
        expect(client.sendList).not.toHaveBeenCalled();
    });

    it('splits 9000 characters into 3 rows with 2 pauses of at least 6 s', async () => {
        const { deps, rows, sleeps } = setup();

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'a'.repeat(9000) },
            deps
        });

        expect(result.ok).toBe(true);
        expect(rows).toHaveLength(3);
        expect(rows.every((r) => r.kind === 'reply' && r.status === 'sent')).toBe(true);
        expect(sleeps).toHaveLength(2);
        expect(sleeps.every((ms) => ms >= 6000)).toBe(true);
    });

    it('marks the row failed and returns the typed error when the client fails', async () => {
        const { deps, rows } = setup({
            results: [{ ok: false, error: { code: 'invalid_recipient', message: 'nope' } }]
        });

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'Hola' },
            deps
        });

        expect(result).toMatchObject({ ok: false, error: { code: 'invalid_recipient' } });
        expect(rows[0]?.status).toBe('failed');
    });

    it('stops at the first failed part and reports how many were sent', async () => {
        const { deps, rows, client } = setup({
            results: [
                { ok: true, wamid: 'w1' },
                { ok: false, error: { code: 'rate_limited', message: 'slow' } }
            ]
        });

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'a'.repeat(9000) },
            deps
        });

        expect(result).toMatchObject({ ok: false, sentParts: 1, error: { code: 'rate_limited' } });
        expect(rows.map((r) => r.status)).toEqual(['sent', 'failed']);
        expect(client.sendText).toHaveBeenCalledTimes(2);
    });

    it('refuses without calling the client or recording when the window is closed', async () => {
        const { deps, rows, client } = setup({ receivedAt: new Date(NOW.getTime() - 25 * HOUR) });

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'Hola' },
            deps
        });

        expect(result).toMatchObject({ ok: false, sentParts: 0, error: { code: 'window_closed' } });
        expect(rows).toHaveLength(0);
        expect(client.sendText).not.toHaveBeenCalled();
    });

    it('sends when the inbound is just inside the window', async () => {
        const { deps, client } = setup({ receivedAt: new Date(NOW.getTime() - 23 * HOUR) });

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'Hola' },
            deps
        });

        expect(result.ok).toBe(true);
        expect(client.sendText).toHaveBeenCalledTimes(1);
    });

    it('refuses when the referenced inbound row no longer exists', async () => {
        const { deps, client } = setup({ receivedAt: null });

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'Hola' },
            deps
        });

        expect(result).toMatchObject({ ok: false, error: { code: 'window_closed' } });
        expect(client.sendText).not.toHaveBeenCalled();
    });

    it('reports not_configured when the client cannot be built', async () => {
        const { deps, rows } = setup();

        const result = await sendWhatsAppMessage({
            ...base,
            content: { type: 'text', body: 'Hola' },
            deps: { ...deps, client: () => null }
        });

        expect(result).toMatchObject({ ok: false, error: { code: 'not_configured' } });
        expect(rows).toHaveLength(0);
    });
});
