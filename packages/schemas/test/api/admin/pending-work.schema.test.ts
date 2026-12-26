import { expect, it } from 'vitest';
import { PendingQueueKeySchema, PendingWorkResponseSchema } from '../../../src/index.js';

const generatedAt = '2026-12-26T12:00:00.000Z';
const row = { key: 'futureQueue', status: 'ok', count: 1, oldestAt: generatedAt };

it('accepts future keys on the wire but not in the registry', () => {
    expect(PendingWorkResponseSchema.parse({ generatedAt, queues: [row] }).queues).toEqual([row]);
    expect(PendingQueueKeySchema.safeParse(row.key).success).toBe(false);
});

it.each([
    { ...row, count: undefined },
    { ...row, status: 'failed' },
    { ...row, status: 'unavailable', count: 0, oldestAt: null }
])('rejects invalid queue rows: %j', (invalid) => {
    expect(PendingWorkResponseSchema.safeParse({ generatedAt, queues: [invalid] }).success).toBe(
        false
    );
});
