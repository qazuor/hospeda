/** A group send in memory, for the unit tests of the engine (HOS-3828). */
import type {
    AcquireDirectEmailGroupSendInput,
    DirectEmailGroupSendHolder,
    EarlyDirectEmailNotice,
    FindEarlyDirectEmailNoticesInput,
    SettleDirectEmailAttemptInput
} from '@repo/db';
import { vi } from 'vitest';

/** Id of the only send of the store. */
export const MESSAGE_ID = 'message-1';

/** Address of person `n`, from 1. */
export const emailOf = (n: number) => `p${n}@example.com`;

/** One group send in memory, with the same rules as the model. */
export function createGroupSendStore(people: number) {
    const rows = Array.from({ length: people }, (_, i) => ({
        id: `r${i + 1}`,
        userId: `u${i + 1}` as string | null,
        email: emailOf(i + 1),
        optOutToken: `secret-token-${i + 1}`,
        status: 'pending',
        providerMessageId: null as string | null
    }));
    const attempts: { recipientId: string; outcome: string | null }[] = [];
    const send = { status: 'queued', lockedBy: '', lockedUntil: 0 };
    const stop = () => {
        send.status = 'stopped';
        for (const row of rows) if (row.status === 'pending') row.status = 'not_sent';
    };
    const stopIfFailing = () => {
        const last = attempts
            .filter(({ outcome }) => outcome !== 'rate_limited' && outcome !== 'skipped')
            .slice(-10);
        if (last.length < 10 || last.some(({ outcome }) => outcome === 'accepted')) return false;
        if (send.status === 'stopped') return false;
        stop();
        return true;
    };
    const held = ({ owner, now }: DirectEmailGroupSendHolder) =>
        send.status === 'sending' && send.lockedBy === owner && send.lockedUntil > now.getTime();
    const model = {
        acquire: vi.fn(async ({ owner, leaseMs, now }: AcquireDirectEmailGroupSendInput) => {
            if (!['queued', 'sending'].includes(send.status)) return null;
            if (send.lockedUntil > now.getTime()) return null;
            Object.assign(send, {
                status: 'sending',
                lockedBy: owner,
                lockedUntil: now.getTime() + leaseMs
            });
            return { messageId: MESSAGE_ID };
        }),
        claimNext: vi.fn(async (holder: DirectEmailGroupSendHolder) => {
            if (!held(holder)) return { status: 'lost' };
            if (stopIfFailing()) return { status: 'stopped' };
            const row = rows.find(({ status }) => status === 'pending');
            if (!row) return { status: 'empty' };
            row.status = 'sending';
            attempts.push({ recipientId: row.id, outcome: null });
            const { id, userId, email, optOutToken } = row;
            return {
                status: 'claimed',
                attemptId: String(attempts.length - 1),
                recipient: { id, userId, email, optOutToken }
            };
        }),
        settle: vi.fn(async (input: SettleDirectEmailAttemptInput) => {
            const attempt = attempts[Number(input.attemptId)];
            const row = rows.find(({ id }) => id === input.recipientId);
            if (!attempt || !row || attempt.outcome) return { recorded: false, stopped: false };
            attempt.outcome = input.outcome;
            if (input.outcome === 'accepted') {
                Object.assign(row, { status: 'sent', providerMessageId: input.providerMessageId });
            }
            if (input.outcome === 'rejected') row.status = 'failed';
            if (input.outcome === 'rate_limited') {
                row.status = send.status === 'sending' ? 'pending' : 'not_sent';
            }
            if (input.outcome === 'skipped') {
                row.status = input.reason === 'opted_out' ? 'suppressed' : 'not_sent';
            }
            return { recorded: true, stopped: stopIfFailing() };
        }),
        finish: vi.fn(async (holder: DirectEmailGroupSendHolder) => {
            if (!held(holder)) return false;
            send.status = 'done';
            return true;
        }),
        findEarlyNotices: vi.fn(
            async (
                _input: FindEarlyDirectEmailNoticesInput
            ): Promise<EarlyDirectEmailNotice[]> => []
        )
    };
    return { rows, attempts, send, stop, model, statuses: () => rows.map(({ status }) => status) };
}
