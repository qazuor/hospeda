import type { PoolClient } from 'pg';
import { getTestPool } from './helpers.ts';

/** Isolate SQL fixtures and expected errors in a rolled-back transaction. */
export async function agreementRollback(body: (client: PoolClient) => Promise<void>) {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await body(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

/** Capture an expected SQL error without aborting the fixture transaction. */
export async function agreementRejection(
    client: PoolClient,
    statement: string,
    params: unknown[] = []
) {
    await client.query('SAVEPOINT rejection');
    try {
        await client.query(statement, params);
        return null;
    } catch (error) {
        return error as { code: string; constraint: string; message: string };
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT rejection');
    }
}

/** A minimal offered agreement, with a private venue line and a free-text benefit. */
export async function agreementFixture(client: PoolClient) {
    const userId = crypto.randomUUID();
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const publicPlanId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await client.query(
        "INSERT INTO users(id, slug, email) VALUES ($1::uuid, $1::text, $1::text || '@example.test')",
        [userId]
    );
    await client.query(
        "INSERT INTO agreement(id, customer_user_id, trade_name, status, created_by) VALUES ($1, $2, 'Trade', 'OFFERED', $2)",
        [agreementId, userId]
    );
    await client.query(
        "INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor, cycle, grace_days, change_kind, status, created_by) VALUES ($1, $2, 1, 'CARD', 1500, 'monthly', 0, 'INITIAL', 'OFFERED', $3)",
        [versionId, agreementId, userId]
    );
    await client.query(
        "INSERT INTO plan(id, vertical, slug, name) VALUES ($1::uuid, 'venue', $1::text, 'Origin')",
        [publicPlanId]
    );
    await client.query(
        "INSERT INTO plan(id, vertical, slug, name, visibility, origin_plan_id) VALUES ($1::uuid, 'venue', $1::text, 'Private', 'PRIVATE', $2)",
        [planId, publicPlanId]
    );
    await client.query(
        "INSERT INTO plan_version(id, plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, 'PRIVATE', 'venue', 0, false, false, 0, false)",
        [planVersionId, planId]
    );
    await client.query(
        "INSERT INTO agreement_version_line(agreement_version_id, vertical, plan_version_id) VALUES ($1, 'venue', $2)",
        [versionId, planVersionId]
    );
    await client.query(
        "INSERT INTO agreement_version_item(agreement_version_id, position, text) VALUES ($1, 1, 'Benefit')",
        [versionId]
    );
    return { userId, agreementId, versionId, publicPlanId, planId, planVersionId };
}
