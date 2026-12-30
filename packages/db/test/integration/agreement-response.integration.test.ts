import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { accountClosureModel } from '../../src/models/account-closure/account-closure.model.ts';
import {
    AgreementAdjustmentRequestModel,
    AgreementResponseModel,
    AgreementWelcomeSeenModel
} from '../../src/models/agreement/agreement-response.model.ts';
import * as schema from '../../src/schemas/index.ts';
import {
    agreementFixture,
    agreementRejection,
    agreementRollback
} from './agreement-test-helpers.ts';
import { closeTestPool } from './helpers.ts';

afterAll(closeTestPool);
describe('agreement response persistence', () => {
    it('erases customer adjustment text through the existing account closure path', async () => {
        await agreementRollback(async (client) => {
            const { versionId, userId } = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            const requests = new AgreementAdjustmentRequestModel();
            await requests.insert({
                tx,
                request: {
                    versionId,
                    customerUserId: userId,
                    requestId: crypto.randomUUID(),
                    message: 'Personal details to erase'
                }
            });
            await accountClosureModel.lockAccount({ tx, userId });
            await accountClosureModel.closeAccount({
                tx,
                userId,
                actorId: userId,
                at: new Date('2026-12-30T12:00:00Z'),
                fingerprintAddress: () => 'test-fingerprint'
            });
            expect((await requests.list({ tx, versionId })).map((row) => row.message)).toEqual([
                '-'
            ]);
        });
    });
    it('models replay exact requests, report text conflicts, and acknowledge welcome only once', async () => {
        await agreementRollback(async (client) => {
            const { versionId, agreementId, userId } = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            const responses = new AgreementResponseModel();
            const requests = new AgreementAdjustmentRequestModel();
            const welcome = new AgreementWelcomeSeenModel();
            expect(await responses.find({ tx, versionId })).toBeNull();
            expect(await welcome.find({ tx, agreementId })).toBeNull();
            await responses.insert({
                tx,
                state: { agreementVersionId: versionId, waitingForTitles: true }
            });
            expect((await responses.find({ tx, versionId }))?.waitingForTitles).toBe(true);
            const request = {
                versionId,
                customerUserId: userId,
                requestId: crypto.randomUUID(),
                message: 'Please adjust the amount'
            };
            expect((await requests.insert({ tx, request })).outcome).toBe('CREATED');
            expect((await requests.insert({ tx, request })).outcome).toBe('REPLAY');
            expect(
                (await requests.insert({ tx, request: { ...request, message: 'Different text' } }))
                    .outcome
            ).toBe('CONFLICT');
            expect((await requests.list({ tx, versionId })).map((row) => row.message)).toEqual([
                request.message
            ]);
            const seenAt = new Date('2026-12-30T12:00:00Z');
            await welcome.acknowledge({
                tx,
                acknowledgement: { agreementId, customerUserId: userId, seenAt }
            });
            await welcome.acknowledge({
                tx,
                acknowledgement: {
                    agreementId,
                    customerUserId: userId,
                    seenAt: new Date('2026-12-31T12:00:00Z')
                }
            });
            expect((await welcome.find({ tx, agreementId }))?.seenAt).toEqual(seenAt);
        });
    });
    it('keeps one response per INITIAL version and separate token-independent clocks', async () => {
        await agreementRollback(async (client) => {
            const { versionId } = await agreementFixture(client);
            await client.query(
                'INSERT INTO agreement_response_state(agreement_version_id, waiting_for_titles) VALUES ($1, true)',
                [versionId]
            );
            expect(
                (
                    await agreementRejection(
                        client,
                        'INSERT INTO agreement_response_state(agreement_version_id, waiting_for_titles) VALUES ($1, false)',
                        [versionId]
                    )
                )?.code
            ).toBe('23505');
            expect(
                (
                    await agreementRejection(
                        client,
                        'INSERT INTO agreement_response_state(agreement_version_id, waiting_for_titles) VALUES ($1, false)',
                        [crypto.randomUUID()]
                    )
                )?.code
            ).toBe('23514');
            expect(
                (
                    await agreementRejection(
                        client,
                        'UPDATE agreement_response_state SET response_expires_at = now() WHERE agreement_version_id = $1',
                        [versionId]
                    )
                )?.constraint
            ).toBe('ck_agreement_response_waiting_clock');
            await client.query(
                "UPDATE agreement_response_state SET waiting_for_titles = false, ready_at = now(), response_expires_at = now() + interval '14 days' WHERE agreement_version_id = $1",
                [versionId]
            );
            expect(
                (
                    await agreementRejection(
                        client,
                        'UPDATE agreement_response_state SET ready_at = NULL WHERE agreement_version_id = $1',
                        [versionId]
                    )
                )?.code
            ).toBe('23514');
            await client.query(
                'UPDATE agreement_response_state SET waiting_for_titles = true, response_expires_at = NULL WHERE agreement_version_id = $1',
                [versionId]
            );
            const { rows } = await client.query(
                'SELECT * FROM agreement_response_state WHERE agreement_version_id = $1',
                [versionId]
            );
            expect(rows[0].ready_at).toBeInstanceOf(Date);
            expect(rows[0].response_expires_at).toBeNull();
            expect(rows[0].created_at).toBeInstanceOf(Date);
        });
    });
    it('retains version history, deduplicates adjustment identity and enforces message boundaries', async () => {
        await agreementRollback(async (client) => {
            const { versionId, agreementId, userId } = await agreementFixture(client);
            const requestId = crypto.randomUUID();
            const insert =
                'INSERT INTO agreement_adjustment_request(version_id, customer_user_id, request_id, message) VALUES ($1,$2,$3,$4)';
            await client.query(insert, [versionId, userId, requestId, 'x'.repeat(2000)]);
            expect(
                (
                    await agreementRejection(client, insert, [
                        versionId,
                        userId,
                        requestId,
                        'Changed'
                    ])
                )?.code
            ).toBe('23505');
            for (const message of ['', ' x ', 'x'.repeat(2001)]) {
                expect(
                    (
                        await agreementRejection(client, insert, [
                            versionId,
                            userId,
                            crypto.randomUUID(),
                            message
                        ])
                    )?.code
                ).toBe('23514');
            }
            expect(
                (
                    await agreementRejection(client, insert, [
                        versionId,
                        crypto.randomUUID(),
                        crypto.randomUUID(),
                        'Text'
                    ])
                )?.code
            ).toBe('23503');
            await client.query(
                "UPDATE agreement_version SET status = 'WITHDRAWN', closed_at = now() WHERE id = $1",
                [versionId]
            );
            const version2 = crypto.randomUUID();
            await client.query(
                "INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor, cycle, grace_days, change_kind, status, created_by) VALUES ($1,$2,2,'CARD',1500,'monthly',0,'INITIAL','OFFERED',$3)",
                [version2, agreementId, userId]
            );
            await client.query(insert, [version2, userId, requestId, 'Second version']);
            const { rows } = await client.query(
                'SELECT message FROM agreement_adjustment_request WHERE version_id = $1',
                [versionId]
            );
            expect(rows).toEqual([{ message: 'x'.repeat(2000) }]);
        });
    });
    it('stores complete terminal reasons and one welcome per agreement', async () => {
        await agreementRollback(async (client) => {
            const { agreementId, userId } = await agreementFixture(client);
            const insert =
                'INSERT INTO agreement_welcome_seen(agreement_id, customer_user_id, seen_at) VALUES ($1,$2,now())';
            await client.query(insert, [agreementId, userId]);
            expect((await agreementRejection(client, insert, [agreementId, userId]))?.code).toBe(
                '23505'
            );
            expect(
                (await agreementRejection(client, insert, [crypto.randomUUID(), userId]))?.code
            ).toBe('23503');
            for (const reason of ['CUSTOMER_CONTINUED_WITHOUT_AGREEMENT', 'OFFER_EXPIRED']) {
                await client.query(
                    "UPDATE agreement SET status = 'WITHDRAWN', ended_at = now(), end_reason = $2 WHERE id = $1",
                    [agreementId, reason]
                );
                expect(
                    (
                        await client.query('SELECT end_reason FROM agreement WHERE id = $1', [
                            agreementId
                        ])
                    ).rows[0].end_reason
                ).toBe(reason);
            }
        });
    });
    it('requires paired interest and exit intent, preserving first interest', async () => {
        await agreementRollback(async (client) => {
            const { versionId, userId } = await agreementFixture(client);
            await client.query(
                'INSERT INTO agreement_response_state(agreement_version_id, waiting_for_titles) VALUES ($1, true)',
                [versionId]
            );
            expect(
                (
                    await agreementRejection(
                        client,
                        'UPDATE agreement_response_state SET interested_at = now() WHERE agreement_version_id = $1',
                        [versionId]
                    )
                )?.constraint
            ).toBe('ck_agreement_response_interest_pair');
            await client.query(
                'UPDATE agreement_response_state SET interested_at = now(), interest_actor_id = $2 WHERE agreement_version_id = $1',
                [versionId, userId]
            );
            expect(
                (
                    await agreementRejection(
                        client,
                        'UPDATE agreement_response_state SET interested_at = NULL, interest_actor_id = NULL WHERE agreement_version_id = $1',
                        [versionId]
                    )
                )?.code
            ).toBe('23514');
            expect(
                (
                    await agreementRejection(
                        client,
                        'UPDATE agreement_response_state SET exit_completed_at = now() WHERE agreement_version_id = $1',
                        [versionId]
                    )
                )?.constraint
            ).toBe('ck_agreement_response_exit_pair');
            await client.query(
                "UPDATE agreement_response_state SET exit_request_id = $2, exit_requested_at = now(), exit_kind = 'CUSTOMER', exit_completed_at = now() WHERE agreement_version_id = $1",
                [versionId, crypto.randomUUID()]
            );
        });
    });
});
