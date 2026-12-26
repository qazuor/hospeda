import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { agreementModel } from '../../src/models/agreement/agreement.model.ts';
import * as schema from '../../src/schemas/index.ts';
import {
    agreementFixture,
    agreementRejection,
    agreementRollback
} from './agreement-test-helpers.ts';
import { closeTestPool, getTestPool } from './helpers.ts';

afterAll(closeTestPool);
const now = new Date('2026-12-26T12:00:00Z');

describe('AgreementModel (HOS-3521)', () => {
    it('reads aggregate identity and ordered terms, and returns null for absent versions', async () => {
        await agreementRollback(async (client) => {
            const f = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            await client.query(
                "INSERT INTO agreement_version_item(agreement_version_id, position, text) VALUES ($1, 3, 'Third'), ($1, 0, 'First')",
                [f.versionId]
            );
            expect(
                await agreementModel.findAgreementIdForVersion({ versionId: f.versionId, tx })
            ).toBe(f.agreementId);
            const terms = await agreementModel.findVersionWithLines({ versionId: f.versionId, tx });
            expect(terms?.agreement.id).toBe(f.agreementId);
            expect(terms?.version.id).toBe(f.versionId);
            expect(terms?.lines).toEqual([
                { vertical: 'venue', planVersionId: f.planVersionId, planName: 'Private' }
            ]);
            expect(terms?.items.map((item) => item.position)).toEqual([0, 1, 3]);
            const absent = { versionId: crypto.randomUUID(), tx };
            expect(await agreementModel.findVersionWithLines(absent)).toBeNull();
            expect(await agreementModel.findAgreementIdForVersion(absent)).toBeNull();
        });
    });

    it('takes FOR UPDATE locks and returns versions in id order', async () => {
        await agreementRollback(async (client) => {
            const f = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            await client.query(
                "INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor, cycle, change_kind, status, closed_at, created_by) VALUES ('00000000-0000-4000-8000-000000000001', $1, 2, 'MANUAL', 1, 'monthly', 'INITIAL', 'WITHDRAWN', now(), $2)",
                [f.agreementId, f.userId]
            );
            await client.query('COMMIT');
            await client.query('BEGIN');
            expect(
                (await agreementModel.lockAgreement({ agreementId: f.agreementId, tx }))?.id
            ).toBe(f.agreementId);
            const versions = await agreementModel.lockVersions({ agreementId: f.agreementId, tx });
            expect(versions.map((v) => v.id)).toEqual([
                '00000000-0000-4000-8000-000000000001',
                f.versionId
            ]);
            const other = await getTestPool().connect();
            try {
                await other.query('BEGIN');
                for (const [table, id] of [
                    ['agreement', f.agreementId],
                    ['agreement_version', f.versionId]
                ]) {
                    expect(
                        (
                            await agreementRejection(
                                other,
                                `SELECT id FROM ${table} WHERE id = $1 FOR UPDATE NOWAIT`,
                                [id]
                            )
                        )?.code
                    ).toBe('55P03');
                }
            } finally {
                await other.query('ROLLBACK');
                other.release();
            }
            expect(
                await agreementModel.lockAgreement({ agreementId: crypto.randomUUID(), tx })
            ).toBeNull();
        });
    });

    it('guards version transitions and preserves the original activation time on closing', async () => {
        await agreementRollback(async (client) => {
            const f = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            expect(
                await agreementModel.transitionVersion({
                    versionId: f.versionId,
                    from: 'APPLYING',
                    to: 'FAILED',
                    now,
                    tx
                })
            ).toBe(false);
            expect(
                await agreementModel.transitionVersion({
                    versionId: f.versionId,
                    from: 'OFFERED',
                    to: 'ACTIVE',
                    now,
                    tx
                })
            ).toBe(true);
            const closed = new Date(now.getTime() + 1000);
            expect(
                await agreementModel.transitionVersion({
                    versionId: f.versionId,
                    from: 'ACTIVE',
                    to: 'SUPERSEDED',
                    now: closed,
                    tx
                })
            ).toBe(true);
            const terms = await agreementModel.findVersionWithLines({ versionId: f.versionId, tx });
            expect(terms?.version.activatedAt).toEqual(now);
            expect(terms?.version.closedAt).toEqual(closed);
            expect(
                await agreementModel.transitionVersion({
                    versionId: crypto.randomUUID(),
                    from: 'OFFERED',
                    to: 'ACTIVE',
                    now,
                    tx
                })
            ).toBe(false);
        });
    });

    it('guards agreement transitions and sets both terminal fields', async () => {
        await agreementRollback(async (client) => {
            const f = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            expect(
                await agreementModel.transitionAgreement({
                    agreementId: f.agreementId,
                    from: 'ACTIVE',
                    to: 'ENDED',
                    endReason: 'ARREARS',
                    now,
                    tx
                })
            ).toBe(false);
            expect(
                await agreementModel.transitionAgreement({
                    agreementId: f.agreementId,
                    from: 'OFFERED',
                    to: 'ACTIVE',
                    now,
                    tx
                })
            ).toBe(true);
            expect(
                await agreementModel.transitionAgreement({
                    agreementId: f.agreementId,
                    from: 'ACTIVE',
                    to: 'ENDED',
                    endReason: 'ARREARS',
                    now,
                    tx
                })
            ).toBe(true);
            const row = await agreementModel.lockAgreement({ agreementId: f.agreementId, tx });
            expect(row?.endedAt).toEqual(now);
            expect(row?.endReason).toBe('ARREARS');
        });
    });

    it('counts live agreements once per plan across historical versions, ignoring ended agreements', async () => {
        await agreementRollback(async (client) => {
            const f = await agreementFixture(client);
            const tx = drizzle(client, { schema });
            const input = { planIds: [f.planId, f.publicPlanId], tx };
            expect(await agreementModel.countLiveAgreementsForPlan(input)).toEqual([
                { planId: f.planId, count: 1 }
            ]);
            const version = crypto.randomUUID();
            await client.query(
                "INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor, cycle, change_kind, status, closed_at, created_by) VALUES ($1, $2, 2, 'MANUAL', 1, 'monthly', 'INITIAL', 'WITHDRAWN', now(), $3)",
                [version, f.agreementId, f.userId]
            );
            await client.query(
                "INSERT INTO agreement_version_line(agreement_version_id, vertical, plan_version_id) VALUES ($1, 'venue', $2)",
                [version, f.planVersionId]
            );
            expect(await agreementModel.countLiveAgreementsForPlan(input)).toEqual([
                { planId: f.planId, count: 1 }
            ]);
            await agreementModel.transitionAgreement({
                agreementId: f.agreementId,
                from: 'OFFERED',
                to: 'WITHDRAWN',
                endReason: 'WITHDRAWN',
                now,
                tx
            });
            expect(await agreementModel.countLiveAgreementsForPlan(input)).toEqual([]);
            expect(await agreementModel.countLiveAgreementsForPlan({ planIds: [], tx })).toEqual(
                []
            );
        });
    });
});
