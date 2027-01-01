/**
 * HOS-4555 (A8.15: AC-20.1, AC-20.2, AC-20.3): what the owner of an activated agreement is shown,
 * and the single acknowledgement that stops highlighting it.
 */
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
    acknowledgeAgreementWelcome,
    readAgreementWelcome
} from '../../../src/services/billing/agreement/read-agreement-welcome.service.js';
import { readOwnAgreements } from '../../../src/services/billing/agreement/read-own-agreements.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { day, MANUAL, offered } from './support/agreement-expiry-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { cleanOffers } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** An activated agreement with its live payer. */
const activated = (paymentMethod: 'CARD' | 'MANUAL' = 'CARD') =>
    getServiceTestDb().transaction((tx) => seedAgreement({ tx, paymentMethod }));

const card = async (o: { userId: string; agreementId: string }) =>
    (await readOwnAgreements({ userId: o.userId, now: day(2) })).agreements.find(
        (entry) => entry.agreementId === o.agreementId
    );

const seen = (o: { userId: string; agreementId: string }, over: { impersonated?: boolean } = {}) =>
    acknowledgeAgreementWelcome({
        userId: o.userId,
        agreementId: o.agreementId,
        impersonated: over.impersonated ?? false,
        now: day(2)
    });

async function venue(
    ownerId: string,
    publicationStatus: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | 'MODERATED' | 'UNPUBLISHED_BY_BILLING',
    createdAt = day(0)
) {
    const id = crypto.randomUUID();
    const d = getServiceTestDb();
    const destinationId = crypto.randomUUID();
    await d.insert(db.destinations).values({
        id: destinationId,
        slug: `welcome-dest-${destinationId.slice(0, 8)}`,
        name: 'Welcome destination',
        destinationType: 'CITY',
        level: 4,
        path: `/welcome/dest-${destinationId.slice(0, 8)}`,
        summary: 'Welcome destination summary',
        description: 'Welcome destination description',
        location: { state: 'Entre Rios', country: 'Argentina' }
    });
    await d.execute(
        db.sql`INSERT INTO venues (id, slug, name, type, summary, description, owner_id,
                destination_id, publication_status, business_lines, inactive_since, deadlines_version,
                created_at)
            VALUES (${id}, ${`welcome-${id}`}, 'La parrilla', 'RESTAURANT',
                'A summary long enough for the row', 'A description long enough for the row',
                ${ownerId}, ${destinationId}, ${publicationStatus}, ARRAY['food']::text[], now(), 1,
                ${createdAt.toISOString()}::timestamptz)`
    );
    return id;
}

describe('AC-20.1 only an activated agreement carries a welcome', () => {
    it('has none while offered, and nothing to acknowledge', async () => {
        const o = await offered(MANUAL);

        expect((await card(o))?.welcome).toBeNull();
        await expect(seen(o)).rejects.toMatchObject({ reason: 'AGREEMENT_NOT_ACTIVE' });
    });

    it.each(['CARD', 'MANUAL'] as const)('highlights the activated %s package', async (method) => {
        const o = await activated(method);

        expect((await card(o))?.welcome).toMatchObject({
            highlighted: true,
            published: [],
            nextActions: [{ vertical: V.VENUE, kind: 'CREATE_LISTING', listingId: null }]
        });
    });

    it('reports drafts as unfinished and only public listings as published', async () => {
        const o = await activated();
        const draft = await venue(o.userId, 'DRAFT');

        expect((await card(o))?.welcome).toMatchObject({
            published: [],
            nextActions: [{ vertical: V.VENUE, kind: 'COMPLETE_LISTING', listingId: draft }]
        });

        const live = await venue(o.userId, 'PUBLISHED');
        expect((await card(o))?.welcome).toMatchObject({
            published: [{ vertical: V.VENUE, listingId: live, name: 'La parrilla' }],
            nextActions: [{ kind: 'COMPLETE_LISTING', listingId: draft }]
        });
    });
});

const actionsOf = async (o: { userId: string; agreementId: string }) =>
    (await card(o))?.welcome?.nextActions;

describe('AC-20.3 drafts, over-quota ones and a resumed claim', () => {
    it('links every draft left over the quota, oldest first', async () => {
        const o = await activated();
        // Quota 1: the activation published one of the claimed drafts.
        await venue(o.userId, 'PUBLISHED', day(-3));
        const newer = await venue(o.userId, 'DRAFT', day(-1));
        const older = await venue(o.userId, 'DRAFT', day(-2));

        expect(await actionsOf(o)).toEqual([
            { vertical: V.VENUE, kind: 'COMPLETE_LISTING', listingId: older, name: 'La parrilla' },
            { vertical: V.VENUE, kind: 'COMPLETE_LISTING', listingId: newer, name: 'La parrilla' }
        ]);
    });

    it('keeps asking for a claimed draft until its owner publishes it', async () => {
        const o = await activated();
        const draft = await venue(o.userId, 'DRAFT');
        expect(await actionsOf(o)).toMatchObject([{ listingId: draft }]);

        await getServiceTestDb().execute(
            db.sql`UPDATE venues SET publication_status = 'PUBLISHED' WHERE id = ${draft}`
        );

        expect(await actionsOf(o)).toEqual([]);
        expect((await card(o))?.welcome?.published).toMatchObject([{ listingId: draft }]);
    });

    it.each([
        ['ARCHIVED', ['CREATE_LISTING']],
        ['MODERATED', ['CREATE_LISTING']],
        ['UNPUBLISHED_BY_BILLING', []]
    ] as const)('never asks to finish a %s listing', async (status, kinds) => {
        const o = await activated();
        await venue(o.userId, status);

        expect((await actionsOf(o))?.map(({ kind }) => kind)).toEqual(kinds);
    });
});

/** The welcome of one vertical, read without seeding a whole agreement line for it. */
const welcomeOf = (userId: string, vertical: V.PARTNER | V.TOURIST) =>
    readAgreementWelcome({
        tx: getServiceTestDb(),
        userId,
        agreementId: crypto.randomUUID(),
        included: { lines: [{ vertical, planName: 'Plan', complements: [] }], items: [] },
        payerStatus: 'ACTIVE'
    });

describe('AC-20.1 partner and tourist', () => {
    it('sends a tourist to the service', async () => {
        const o = await activated();

        expect((await welcomeOf(o.userId, V.TOURIST)).nextActions).toMatchObject([
            { vertical: 'tourist', kind: 'USE_SERVICE' }
        ]);
    });

    it.each([
        ['nothing loaded', {}, true],
        ['only a logo', { logoUrl: 'https://cdn.test/l.png' }, true],
        ['both live', { logoUrl: 'https://cdn.test/l.png', description: 'Somos' }, false],
        [
            'both awaiting review',
            {
                pendingLogoUrl: 'https://cdn.test/l.png',
                pendingDescription: 'Somos',
                contentReviewState: 'pending'
            },
            false
        ]
    ] as const)('asks a partner for the profile: %s', async (_n, content, asks) => {
        const o = await activated();
        const id = crypto.randomUUID();
        await getServiceTestDb()
            .insert(db.partners)
            .values({
                name: 'Welcome partner',
                slug: `welcome-partner-${id}`,
                type: 'business',
                ownerUserId: o.userId,
                ...content
            } as typeof db.partners.$inferInsert);

        const actions = (await welcomeOf(o.userId, V.PARTNER)).nextActions;

        expect(actions.map(({ kind }) => kind)).toEqual(asks ? ['PARTNER_PROFILE'] : []);
    });
});

describe('a package in arrears', () => {
    it.each([
        'GRACE_PERIOD',
        'SUSPENDED'
    ] as const)('is not highlighted in %s, and is once it is up to date', async (status) => {
        const o = await activated();
        const setPayer = (value: typeof status | 'ACTIVE') =>
            getServiceTestDb()
                .update(db.subscriptions)
                .set({ status: value })
                .where(db.eq(db.subscriptions.id, o.payerId));

        await setPayer(status);
        expect((await card(o))?.welcome?.highlighted).toBe(false);

        await setPayer('ACTIVE');
        expect((await card(o))?.welcome?.highlighted).toBe(true);
    });
});

describe('AC-20.2 one acknowledgement per agreement', () => {
    it('stops highlighting, keeps the summary and survives a repeat', async () => {
        const o = await activated();

        await seen(o);
        await seen(o);

        expect((await card(o))?.welcome).toMatchObject({
            highlighted: false,
            nextActions: [{ vertical: V.VENUE }]
        });
        const rows = await getServiceTestDb()
            .select()
            .from(db.agreementWelcomeSeen)
            .where(db.eq(db.agreementWelcomeSeen.agreementId, o.agreementId));
        expect(rows).toHaveLength(1);
    });

    it('refuses a foreign account and an impersonated session', async () => {
        const o = await activated();

        await expect(seen({ ...o, userId: crypto.randomUUID() })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        await expect(seen(o, { impersonated: true })).rejects.toMatchObject({
            code: 'FORBIDDEN'
        });
        expect((await card(o))?.welcome?.highlighted).toBe(true);
    });
});

describe('two agreements of one customer', () => {
    it('keeps one acknowledgement per agreement', async () => {
        const old = await activated();
        await seen(old);
        // Only one agreement is ACTIVE at a time: the old one ends before the new one activates.
        await getServiceTestDb()
            .update(db.agreements)
            .set({ status: 'ENDED', endReason: 'STAFF_CANCELLED', endedAt: day(2) })
            .where(db.eq(db.agreements.id, old.agreementId));

        const next = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId: old.userId, lines: [{ vertical: 'experience' }] })
        );

        expect(await card(old)).toBeUndefined();
        expect((await card(next))?.welcome?.highlighted).toBe(true);
    });
});
