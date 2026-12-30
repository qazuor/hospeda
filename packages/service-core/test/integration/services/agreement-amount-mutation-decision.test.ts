import { randomUUID } from 'node:crypto';
import { domainEventModel } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import {
    createRecordedAmountMutationDecisions,
    recordAmountMutationDecided
} from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decision.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

afterAll(closeServiceTestPool);

const DECIDED_AT = new Date('2026-12-01T12:00:00.000Z');

/** Commits one decision, as the reader uses its own connection. */
async function record(input: {
    readonly subscriptionId: string;
    readonly transition: 'S30' | 'S37' | 'S10' | 'S53';
    readonly decidedAt?: Date;
    readonly changes?: Parameters<typeof recordAmountMutationDecided>[0]['changes'];
}): Promise<void> {
    await getServiceTestDb().transaction(async (tx) => {
        await recordAmountMutationDecided({
            decidedAt: DECIDED_AT,
            actor: { type: 'admin', id: randomUUID() },
            correlationId: randomUUID(),
            ...input,
            tx
        });
    });
}

const findLatest = (subscriptionId: string) =>
    createRecordedAmountMutationDecisions().findLatest({ subscriptionId });

describe('recorded amount decisions of agreements (AC-8.12)', () => {
    it('reads an S53 back with the version it applies', async () => {
        const subscriptionId = randomUUID();
        const agreementVersionId = randomUUID();
        await record({
            subscriptionId,
            transition: 'S53',
            changes: [
                { field: 'agreement_version.amount_minor', old: 200, new: 100 },
                { field: 'agreement_version_id', new: agreementVersionId }
            ]
        });

        expect(await findLatest(subscriptionId)).toEqual({
            transition: 'S53',
            decidedAt: DECIDED_AT,
            agreementVersionId
        });
    });

    it('reads inside the transaction it is given', async () => {
        const subscriptionId = randomUUID();
        await getServiceTestDb().transaction(async (tx) => {
            await recordAmountMutationDecided({
                subscriptionId,
                transition: 'S30',
                decidedAt: DECIDED_AT,
                actor: { type: 'admin', id: randomUUID() },
                correlationId: randomUUID(),
                tx
            });
            const decisions = createRecordedAmountMutationDecisions();
            expect(await decisions.findLatest({ subscriptionId, tx })).toMatchObject({
                transition: 'S30'
            });
            expect(await findLatest(subscriptionId)).toBeNull();
        });
    });

    it.each([
        'S30',
        'S37',
        'S10'
    ] as const)('answers no version for %s, whatever its changes say', async (transition) => {
        const subscriptionId = randomUUID();
        await record({
            subscriptionId,
            transition,
            changes: [{ field: 'agreement_version_id', new: randomUUID() }]
        });

        expect(await findLatest(subscriptionId)).toEqual({
            transition,
            decidedAt: DECIDED_AT,
            agreementVersionId: null
        });
    });

    it.each([
        ['no changes', []],
        ['another field', [{ field: 'subscription.status', new: randomUUID() }]],
        ['only the old version', [{ field: 'agreement_version_id', old: randomUUID() }]],
        ['a value that is not a uuid', [{ field: 'agreement_version_id', new: 'v2' }]]
    ])('fails closed on an S53 with %s', async (_name, changes) => {
        const subscriptionId = randomUUID();
        await record({ subscriptionId, transition: 'S53', changes });

        await expect(findLatest(subscriptionId)).rejects.toMatchObject({
            reason: 'INVALID_RECORDED_AMOUNT_MUTATION_VERSION'
        });
    });

    it('still fails closed on an unknown reason', async () => {
        const subscriptionId = randomUUID();
        await domainEventModel.insert({
            eventType: 'subscription.amount_mutation_decided',
            entityType: 'subscription',
            entityId: subscriptionId,
            actorType: 'admin',
            actorId: randomUUID(),
            correlationId: randomUUID(),
            changes: [],
            reason: 'S99',
            occurredAt: DECIDED_AT,
            tx: getServiceTestDb()
        });

        await expect(findLatest(subscriptionId)).rejects.toMatchObject({
            reason: 'INVALID_RECORDED_AMOUNT_MUTATION_TRANSITION'
        });
    });

    it('ignores a later event of another type on the same subscription', async () => {
        const subscriptionId = randomUUID();
        await record({ subscriptionId, transition: 'S30' });
        await domainEventModel.insert({
            eventType: 'subscription.scheduled_change_applied',
            entityType: 'subscription',
            entityId: subscriptionId,
            actorType: 'job',
            actorId: null,
            correlationId: randomUUID(),
            changes: [],
            reason: 'S36',
            occurredAt: new Date(DECIDED_AT.getTime() + 60_000),
            tx: getServiceTestDb()
        });

        expect(await findLatest(subscriptionId)).toMatchObject({ transition: 'S30' });
    });

    it('never reads the failure of a version (AV7) as an amount decision', async () => {
        const subscriptionId = randomUUID();
        const agreementVersionId = randomUUID();
        await record({
            subscriptionId,
            transition: 'S53',
            changes: [{ field: 'agreement_version_id', new: agreementVersionId }]
        });
        await domainEventModel.insert({
            eventType: 'agreement_version.failed',
            entityType: 'agreement_version',
            entityId: agreementVersionId,
            actorType: 'admin',
            actorId: randomUUID(),
            correlationId: randomUUID(),
            changes: [{ field: 'agreement_version.status', old: 'APPLYING', new: 'FAILED' }],
            reason: 'AV7',
            occurredAt: new Date(DECIDED_AT.getTime() + 60_000),
            tx: getServiceTestDb()
        });

        expect(await findLatest(subscriptionId)).toMatchObject({
            transition: 'S53',
            agreementVersionId
        });
    });
});
