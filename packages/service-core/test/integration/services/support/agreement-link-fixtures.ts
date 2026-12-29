/** Fixtures of the agreement payment links (HOS-3359, HOS-3352). */

import { createHash, randomBytes } from 'node:crypto';
import {
    type AGREEMENT_LINK_REVOKE_REASONS,
    agreementLinks,
    asc,
    eq,
    idempotencyKeys,
    subscriptions,
    users
} from '@repo/db';
import { agreementFixtureNow, seedAgreement } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';

export const LINK_NOW = agreementFixtureNow;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const hoursFromNow = (hours: number) => new Date(LINK_NOW.getTime() + hours * HOUR_MS);

/** The stored result of a creation the customer can still pay. */
export const APPLIED_CREATION = {
    authorizationId: 'pre-1',
    applied: true,
    checkoutUrl: 'https://checkout.example.test/'
};

/** Inserts one link and returns its plaintext token, which only a test ever keeps. */
export async function seedLink(input: {
    readonly versionId: string;
    readonly customerUserId: string;
    readonly consumedBy?: string;
    readonly consumedAt?: Date;
    readonly expiresAt?: Date;
    readonly revoked?: (typeof AGREEMENT_LINK_REVOKE_REASONS)[number];
}) {
    const id = crypto.randomUUID();
    const token = randomBytes(32).toString('base64url');
    await getServiceTestDb()
        .insert(agreementLinks)
        .values({
            id,
            tokenHash: createHash('sha256').update(token).digest('hex'),
            customerUserId: input.customerUserId,
            agreementVersionId: input.versionId,
            expiresAt: input.expiresAt ?? hoursFromNow(24),
            locale: 'pt',
            createdBy: input.customerUserId,
            ...(input.consumedBy
                ? {
                      consumedAt: input.consumedAt ?? hoursFromNow(-1),
                      consumedSubscriptionId: input.consumedBy
                  }
                : {}),
            ...(input.revoked ? { revokedAt: hoursFromNow(-1), revokeReason: input.revoked } : {})
        });
    return { id, token };
}

export async function linkRow(id: string) {
    const [row] = await getServiceTestDb()
        .select()
        .from(agreementLinks)
        .where(eq(agreementLinks.id, id));
    if (!row) throw new Error('Link disappeared');
    return row;
}

/** Adds a creation key to a payer; completed unless `result` is `null`. */
export async function seedCreateKey(input: {
    readonly payerId: string;
    readonly result: unknown;
    readonly createdAt?: Date;
}) {
    const key = crypto.randomUUID();
    await getServiceTestDb()
        .insert(idempotencyKeys)
        .values({
            key,
            operation: 'PREAPPROVAL_CREATE',
            subjectId: input.payerId,
            result: input.result,
            completedAt: input.result === null ? null : LINK_NOW,
            createdAt: input.createdAt ?? LINK_NOW
        });
    return key;
}

/** A committed offer with its payer in the given state and no link yet. */
export async function offeredAgreement(
    input: Omit<Parameters<typeof seedAgreement>[0], 'tx'> = {}
) {
    return getServiceTestDb().transaction((tx) =>
        seedAgreement({ tx, state: 'PENDING', ...input })
    );
}

/** Leaves the version with no live payer. */
export async function abandonPayer(payerId: string) {
    const db = getServiceTestDb();
    await db
        .update(subscriptions)
        .set({ status: 'ABANDONED' })
        .where(eq(subscriptions.payerSubscriptionId, payerId));
    await db
        .update(subscriptions)
        .set({ status: 'ABANDONED' })
        .where(eq(subscriptions.id, payerId));
}

/** Inserts another pending CARD payer on a version, as an authorize would. */
export async function insertPayer(input: {
    readonly versionId: string;
    readonly userId: string;
    readonly tx?: Parameters<typeof seedAgreement>[0]['tx'];
}) {
    const id = crypto.randomUUID();
    await (input.tx ?? getServiceTestDb()).insert(subscriptions).values({
        id,
        userId: input.userId,
        class: 'ACUERDO',
        agreementVersionId: input.versionId,
        paymentMethod: 'CARD',
        status: 'PENDING_AUTHORIZATION',
        createdAt: LINK_NOW
    });
    return id;
}

/** Every link of a version, oldest first. */
export const linksOf = (versionId: string) =>
    getServiceTestDb()
        .select()
        .from(agreementLinks)
        .where(eq(agreementLinks.agreementVersionId, versionId))
        .orderBy(asc(agreementLinks.createdAt));

/** A committed staff account. */
export async function seedStaff() {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(users)
        .values({ id, slug: id, email: `${id}@example.test` });
    return id;
}
