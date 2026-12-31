/** HOS-4542 (A8.2, AC-21.1): a title to settle warns the offer and still refuses activation. */
import { eq, subscriptions } from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { evaluateAgreementAuthorize } from '../../../src/services/billing/agreement/evaluate-agreement-authorize.js';
import { previewAgreementOffer } from '../../../src/services/billing/agreement/preview-agreement-offer.service.js';
import { validateAgreementTerms } from '../../../src/services/billing/agreement/validate-agreement-terms.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { offerRequest, seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people, written } from './support/agreement-offer-harness.js';
import {
    offerWriteCounts,
    type SeededTitle,
    seedTitleSubscription,
    WARNING_TITLES
} from './support/agreement-title-fixtures.js';
import { seedComplement, seedScopedAddon } from './support/scoped-complement-fixtures.js';

afterEach(cleanOffers);
afterAll(closeServiceTestPool);

const request = async (userId: string, method: 'CARD' | 'MANUAL' = 'CARD') =>
    offerRequest({
        userId,
        paymentMethod: method,
        graceDays: method === 'CARD' ? 5 : null,
        lines: [await lineOf(V.VENUE)]
    });

type Request = Awaited<ReturnType<typeof request>>;

const preview = ({ customer, tradeName: _, internalNotes: _notes, ...terms }: Request) =>
    previewAgreementOffer({ customer, terms, now: agreementFixtureNow });

const reasonOf = (title: SeededTitle) =>
    title.kind === 'SUBSCRIPTION'
        ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT';

const subscriptionsOf = (userId: string) =>
    getServiceTestDb().select().from(subscriptions).where(eq(subscriptions.userId, userId));

const authorizeBlockers = async (input: {
    readonly userId: string;
    readonly body: Request;
    readonly versionId: string;
}) => {
    const { customer: _, tradeName: _name, internalNotes: _notes, ...terms } = input.body;
    return validateAgreementTerms({
        customerUserId: input.userId,
        terms,
        at: 'AUTHORIZE',
        versionId: input.versionId
    });
};

describe.each(WARNING_TITLES)('AC-21.1 with %s', (_name, seed) => {
    it('previews a warning, offers by card and refuses the authorization', async () => {
        const { userId, actor } = await people();
        const title = await seed({ userId, grantedBy: actor.id });
        const body = await request(userId);
        const before = await offerWriteCounts();

        const listed = await preview(body);

        expect(await offerWriteCounts()).toEqual(before);
        expect(listed).toMatchObject({ valid: true, problems: [], blocking: [] });
        expect(listed.warnings).toEqual([
            {
                reason: reasonOf(title),
                row: {
                    kind: title.kind,
                    id: title.id,
                    vertical: 'venue',
                    status: title.status,
                    paymentMethod: title.paymentMethod
                },
                serviceEndsAt: title.serviceEndsAt
            }
        ]);

        const { agreementId, versionId } = await offer(actor, body);

        await expect(evaluateAgreementAuthorize({ agreementId, versionId })).resolves.toMatchObject(
            { allowed: false, reason: reasonOf(title) }
        );
    });

    it('stores a MANUAL offer alone, with no family, installment or mail', async () => {
        const { userId, actor } = await people();
        await seed({ userId, grantedBy: actor.id });
        const body = await request(userId, 'MANUAL');
        const rows = await subscriptionsOf(userId);
        const before = (await offerWriteCounts()) as Record<string, unknown>;

        const { versionId } = await offer(actor, body);

        expect((await written(userId)).versions.map(({ status }) => status)).toEqual(['OFFERED']);
        expect(await subscriptionsOf(userId)).toEqual(rows);
        const after = (await offerWriteCounts()) as Record<string, unknown>;
        expect([after.installments, after.mails]).toEqual([before.installments, before.mails]);
        expect((await authorizeBlockers({ userId, body, versionId })).blocking).toHaveLength(1);
    });
});

describe('AC-1.7 what neither warns nor refuses, and what still refuses', () => {
    it('a user-scoped add-on neither warns nor blocks (D20)', async () => {
        const { userId } = await people();
        const db = getServiceTestDb();
        const complementId = await seedComplement(db, { userId });
        await seedScopedAddon(db, {
            ownerId: userId,
            scopeType: 'USER',
            complementSubscriptionId: complementId,
            targetId: null
        });

        await expect(preview(await request(userId))).resolves.toMatchObject({
            valid: true,
            problems: [],
            warnings: [],
            blocking: []
        });
    });

    it('a live tourist plan under a VIP-inheriting line stays a refusal', async () => {
        const { userId, actor } = await people();
        const title = await seedTitleSubscription({ userId, vertical: 'tourist' });
        const planVersionId = await seedPrivatePlanVersion(getServiceTestDb(), {
            vertical: 'venue',
            inheritsTouristVip: true
        });
        const body = offerRequest({ userId, lines: [{ vertical: V.VENUE, planVersionId }] });
        const before = await offerWriteCounts();

        await expect(preview(body)).resolves.toMatchObject({
            valid: false,
            problems: [{ code: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION', vertical: 'tourist' }],
            warnings: [],
            blocking: [{ id: title.id, vertical: 'tourist' }]
        });
        await expect(offer(actor, body)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        });
        expect(await offerWriteCounts()).toEqual(before);
    });

    it('another unanswered offer stays a refusal, warnings or not', async () => {
        const { userId, actor } = await people();
        await offer(actor, await request(userId));

        await expect(offer(actor, await request(userId))).rejects.toMatchObject({
            reason: 'AGREEMENT_ALREADY_OFFERED'
        });
    });

    it('the attempt being authorized never blocks itself (AC-3.10)', async () => {
        const { userId } = await people();
        const seeded = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, state: 'PENDING' })
        );
        const body = await request(userId);

        const own = await authorizeBlockers({ userId, body, versionId: seeded.versionId });

        expect(own.blocking).toEqual([]);
        expect(own.warnings).toEqual([]);
    });
});
