import { DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import type {
    DirectEmailProviderEvent,
    ProviderEventRowState
} from '../../../src/models/direct-email/directEmailRecipient.model.ts';
import {
    DirectEmailRecipientModel,
    resolveProviderEventUpdate
} from '../../../src/models/direct-email/directEmailRecipient.model.ts';
import type { DrizzleClient } from '../../../src/types.ts';
import { DbError } from '../../../src/utils/error.ts';
import { dbLogger } from '../../../src/utils/logger.ts';

const { SENT, DELIVERED, OPENED, BOUNCED, FAILED, SUPPRESSED } = DirectEmailRecipientStatusEnum;
const T1 = new Date('2026-11-28T10:00:00Z');
const T2 = new Date('2026-11-28T10:05:00Z');

const row = (overrides: Partial<ProviderEventRowState> = {}): ProviderEventRowState => ({
    status: SENT,
    deliveredAt: null,
    openedAt: null,
    bouncedAt: null,
    ...overrides
});

/** Applies events in order the way the webhook does, feeding each result back as the row. */
function replay(events: ReadonlyArray<readonly [DirectEmailProviderEvent, Date]>) {
    let state = row();
    for (const [event, at] of events) {
        const update = resolveProviderEventUpdate({ row: state, event, at });
        if (update) state = { ...state, ...update } as ProviderEventRowState;
    }
    return state;
}

describe('resolveProviderEventUpdate (HOS-2685, AC-9)', () => {
    it.each<[DirectEmailProviderEvent, Record<string, unknown>]>([
        ['delivered', { status: DELIVERED, deliveredAt: T1 }],
        ['opened', { status: OPENED, openedAt: T1 }],
        ['hard_bounce', { status: BOUNCED, bouncedAt: T1 }],
        ['soft_bounce', { bouncedAt: T1 }]
    ])('maps %s from sent', (event, expected) => {
        expect(resolveProviderEventUpdate({ row: row(), event, at: T1 })).toEqual(expected);
    });

    it('a soft bounce is not terminal: delivered and opened still advance the row', () => {
        // Regression: soft_bounce used to set status BOUNCED, which blocked both.
        const state = replay([
            ['soft_bounce', T1],
            ['delivered', T2],
            ['opened', T2]
        ]);

        expect(state.status).toBe(OPENED);
        expect(state.bouncedAt).toEqual(T1);
        expect(state.deliveredAt).toEqual(T2);
        expect(state.openedAt).toEqual(T2);
    });

    it('a late delivered still fills delivered_at after opened, without regressing the status', () => {
        // Regression: delivered only applied to status sent, so delivered_at stayed null.
        const state = replay([
            ['opened', T1],
            ['delivered', T2]
        ]);

        expect(state.status).toBe(OPENED);
        expect(state.openedAt).toEqual(T1);
        expect(state.deliveredAt).toEqual(T2);
    });

    it('keeps the first timestamp of each kind on a duplicate event', () => {
        const state = replay([
            ['delivered', T1],
            ['delivered', T2],
            ['opened', T1],
            ['opened', T2]
        ]);

        expect(state.deliveredAt).toEqual(T1);
        expect(state.openedAt).toEqual(T1);
        expect(resolveProviderEventUpdate({ row: state, event: 'opened', at: T2 })).toBeNull();
    });

    it('a hard bounce wins over a soft one and is terminal', () => {
        const state = replay([
            ['soft_bounce', T1],
            ['hard_bounce', T2],
            ['delivered', T2],
            ['opened', T2]
        ]);

        expect(state.status).toBe(BOUNCED);
        expect(state.bouncedAt).toEqual(T2);
        expect(state.deliveredAt).toBeNull();
        expect(state.openedAt).toBeNull();
    });

    it.each([FAILED, SUPPRESSED])('never touches a %s row', (status) => {
        for (const event of ['delivered', 'opened', 'hard_bounce', 'soft_bounce'] as const) {
            expect(resolveProviderEventUpdate({ row: row({ status }), event, at: T1 })).toBeNull();
        }
    });
});

/** Fake client: serves `current` to select(), records the SET clause of update(). */
function buildClient(input: {
    readonly current: Record<string, unknown> | undefined;
    readonly updated?: Record<string, unknown> | undefined;
}) {
    const set = vi.fn();
    const selectChain = {
        from: () => selectChain,
        where: () => selectChain,
        limit: async () => (input.current ? [input.current] : [])
    };
    const updateChain = {
        set: (value: unknown) => {
            set(value);
            return updateChain;
        },
        where: () => updateChain,
        returning: async () => (input.updated ? [input.updated] : [])
    };
    const client = {
        select: () => selectChain,
        update: () => updateChain
    } as unknown as DrizzleClient;
    return { client, set };
}

describe('DirectEmailRecipientModel.applyProviderEvent', () => {
    const model = new DirectEmailRecipientModel();

    it('writes the resolved update and returns the updated row', async () => {
        const { client, set } = buildClient({
            current: { id: 'r1', ...row() },
            updated: { id: 'r1' }
        });

        const result = await model.applyProviderEvent(
            { providerMessageId: '<m1>', event: 'delivered', at: T1 },
            client
        );

        expect(set).toHaveBeenCalledWith({ status: DELIVERED, deliveredAt: T1 });
        expect(result).toEqual({ id: 'r1' });
    });

    it('returns null for an unknown message id without writing', async () => {
        const { client, set } = buildClient({ current: undefined });

        const result = await model.applyProviderEvent(
            { providerMessageId: '<none>', event: 'delivered', at: T1 },
            client
        );

        expect(result).toBeNull();
        expect(set).not.toHaveBeenCalled();
    });

    it('returns null without writing when the event changes nothing', async () => {
        const { client, set } = buildClient({
            current: { id: 'r1', ...row({ status: OPENED, deliveredAt: T1, openedAt: T1 }) }
        });

        const result = await model.applyProviderEvent(
            { providerMessageId: '<m1>', event: 'opened', at: T2 },
            client
        );

        expect(result).toBeNull();
        expect(set).not.toHaveBeenCalled();
    });
});

describe('DirectEmailRecipientModel error privacy (HOS-3315)', () => {
    const TOKEN = 'abc.secret-opt-out-token';
    const failure = () =>
        new Error(`Failed query: insert into "direct_email_recipient" params: ${TOKEN}`, {
            cause: {
                code: '23505',
                constraint: 'direct_email_recipient_opt_out_token_uidx',
                detail: `Key (opt_out_token)=(${TOKEN}) already exists.`
            }
        });
    /** A query builder whose every step returns itself and whose result is `settle()`. */
    const client = (settle: () => Promise<unknown>) => {
        const chain: Record<string, unknown> = {};
        for (const step of ['insert', 'values', 'update', 'set', 'select', 'from', 'where']) {
            chain[step] = () => chain;
        }
        chain.returning = settle;
        chain.limit = settle;
        return chain as unknown as DrizzleClient;
    };
    const calls = (tx: DrizzleClient) => {
        const model = new DirectEmailRecipientModel();
        return {
            create: () => model.create({ optOutToken: TOKEN }, tx),
            update: () => model.update({ optOutToken: TOKEN }, { status: SENT }, tx),
            findByOptOutToken: () => model.findByOptOutToken(TOKEN, tx)
        };
    };

    it.each([
        'create',
        'update',
        'findByOptOutToken'
    ] as const)('%s logs and throws the SQLSTATE and constraint, never the token', async (method) => {
        const logged = vi.spyOn(dbLogger, 'error').mockImplementation(() => undefined);

        const error = await calls(client(async () => Promise.reject(failure())))
            [method]()
            .catch((caught: unknown) => caught as DbError);

        expect(error).toBeInstanceOf(DbError);
        const thrown = error as DbError;
        expect(thrown.message).toBe(`directEmailRecipients.${method} failed (SQLSTATE 23505)`);
        expect(thrown.cause).toMatchObject({
            cause: { code: '23505', constraint: 'direct_email_recipient_opt_out_token_uidx' }
        });
        expect(logged).toHaveBeenCalledTimes(1);
        const text = JSON.stringify(logged.mock.calls);
        expect(text).toContain('23505');
        expect(text).toContain('direct_email_recipient_opt_out_token_uidx');
        for (const value of [text, JSON.stringify(thrown), String(thrown.stack)]) {
            expect(value).not.toContain(TOKEN);
        }
        logged.mockRestore();
    });

    it('logs a written row without its address, token or provider text (HOS-3319)', async () => {
        const logged = vi.spyOn(dbLogger, 'debug').mockImplementation(() => undefined);
        const model = new DirectEmailRecipientModel();
        const tx = client(async () => [{ id: 'r1' }]);

        await model.create(
            { messageId: 'm1', email: 'ana@example.com', optOutToken: TOKEN, status: FAILED },
            tx
        );
        await model.update(
            { optOutToken: TOKEN },
            { status: FAILED, errorMessage: 'Mailbox of Ana is full' },
            tx
        );

        expect(logged).toHaveBeenCalledTimes(2);
        const text = JSON.stringify(logged.mock.calls);
        expect(text).toContain('m1');
        for (const value of ['ana@example.com', TOKEN, 'Mailbox of Ana']) {
            expect(text).not.toContain(value);
        }
        logged.mockRestore();
    });

    it('keeps the base contract: the written row, null for no match, no empty filter', async () => {
        const stored = { id: 'r1' };
        expect(await calls(client(async () => [stored])).create()).toBe(stored);
        expect(await calls(client(async () => [stored])).update()).toBe(stored);
        expect(await calls(client(async () => [])).update()).toBeNull();
        await expect(calls(client(async () => [])).create()).rejects.toBeInstanceOf(DbError);
        const model = new DirectEmailRecipientModel();
        const tx = client(async () => [stored]);
        await expect(model.update({}, { status: SENT }, tx)).rejects.toThrow('cannot be empty');
        expect(await model.update({ id: 'r1' }, {}, tx)).toBeNull();
    });
});
