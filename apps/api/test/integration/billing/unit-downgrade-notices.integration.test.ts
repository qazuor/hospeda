/**
 * The two emails of a plan change for an owner with complexes and hotels (HOS-4114): what stayed and
 * what was stored, and the reminder to choose. Both go through the production job, the coverage
 * listener and the outbox, and are rendered by the production sender.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodations,
    accommodationUnits,
    asc,
    emailOutbox,
    eq,
    getDb,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import { OutboxMailObsoleteError } from '@repo/notifications';
import { LimitKeyEnum, VerticalEnum } from '@repo/schemas';
import { sendUnitChoiceReminders } from '@repo/service-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recalculateCoverage } from '../../../../../packages/verticals/src/publication/coverage-recalculation';
import { buildOutboxSenderRender } from '../../../src/cron/jobs/email-outbox-sender.job';
import { subscriptionScheduledChangeJob } from '../../../src/cron/jobs/subscription-scheduled-change.job';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
import { getListingAccessPorts } from '../../../src/utils/listing-access/ports';
import {
    drainListingCoverageRecalculations,
    subscribeListingCoverageRecalculation
} from '../../../src/utils/listing-publication/coverage-listener';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import {
    createOwner,
    ensureAccommodationCatalog
} from '../listing-publication/publication-routes.helpers';
import { commonListings } from '../listing-publication/unit-publication.helpers';
import { agedUnits, expectStable, inState, type Limits, seedPlan } from './unit-downgrade.helpers';

const vertical: VerticalEnum.ACCOMMODATION = VerticalEnum.ACCOMMODATION;
const START = new Date('2026-10-10T12:00:00.000Z');
const HOUR = 3_600_000;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const HOTEL = LimitKeyEnum.MAX_HOTEL_ROOMS;
const APPLIED = 'verticals.unit-downgrade-applied';
const REMINDER = 'billing.unit-downgrade-reminder';

let now = START;
const advance = (hours = 1) => {
    now = new Date(now.getTime() + hours * HOUR);
    return now;
};
let stopListening: (() => void) | undefined;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => now } });
});
beforeEach(async () => {
    now = START;
    await testDb.clean();
    await ensureAccommodationCatalog();
    stopListening = subscribeListingCoverageRecalculation();
});
afterEach(async () => {
    await drainListingCoverageRecalculations();
    stopListening?.();
    await testDb.clean();
});
afterAll(async () => testDb.teardown());

/** An owner with room for everything and a smaller plan queued `hours` from now. */
async function ownerWithQueued({
    target,
    hours,
    keepSelection = null
}: {
    readonly target: Limits;
    readonly hours: number;
    readonly keepSelection?: Record<string, string[]> | null;
}) {
    const { id: ownerId } = await createOwner();
    const source = await seedPlan({ [LISTINGS]: 20, [COMPLEX]: 20, [HOTEL]: 20 });
    const lower = await seedPlan(target);
    const [subscription] = await getDb()
        .insert(subscriptions)
        .values({
            userId: ownerId,
            vertical,
            ...source,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    if (!subscription) throw new Error('Subscription insert failed');
    const [queued] = await getDb()
        .insert(subscriptionScheduledChanges)
        .values({
            subscriptionId: subscription.id,
            targetPlanVersionId: lower.planVersionId,
            targetBillingOptionId: lower.billingOptionId,
            effectiveAt: new Date(now.getTime() + hours * HOUR),
            keepSelection
        })
        .returning({ id: subscriptionScheduledChanges.id });
    if (!queued) throw new Error('Scheduled change insert failed');
    return { ownerId, subscriptionId: subscription.id, changeId: queued.id };
}

async function runJob(dryRun = false) {
    const result = await subscriptionScheduledChangeJob.handler({
        logger: apiLogger,
        startedAt: new Date(),
        dryRun
    } as never);
    await drainListingCoverageRecalculations();
    return result;
}

const mailsOf = async (ownerId: string, template: string) =>
    (
        await getDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, ownerId))
            .orderBy(asc(emailOutbox.createdAt))
    ).filter((row) => row.template === template);

/** What the production sender would send. */
async function render(row: typeof emailOutbox.$inferSelect | undefined) {
    if (!row) throw new Error('Mail not found');
    const mail = await buildOutboxSenderRender({ siteUrl: 'https://hospeda.test' })({ row });
    return {
        subject: mail.subject,
        html: renderToStaticMarkup(mail.react).replaceAll('<!-- -->', '')
    };
}

const setChange = (changeId: string, values: Record<string, unknown>) =>
    getDb()
        .update(subscriptionScheduledChanges)
        .set(values)
        .where(eq(subscriptionScheduledChanges.id, changeId));

describe('the email of an applied change', () => {
    it('one message tells the 2 that stayed and the 10 stored (AC-15.5, AC-16.4, AC-16.12)', async () => {
        const { ownerId } = await ownerWithQueued({ target: { [COMPLEX]: 2 }, hours: -1 });
        const { published } = await agedUnits({ ownerId, published: 12 });

        await runJob();
        await expectStable(ownerId, advance);

        const mails = await mailsOf(ownerId, APPLIED);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({
            families: [
                {
                    family: 'COMPLEX',
                    limit: 2,
                    keptBy: 'OLDEST',
                    listings: [{ publishedUnitIds: [...published.slice(0, 2)].sort() }]
                }
            ]
        });
        const { subject, html } = await render(mails[0]);
        expect(subject).toBe('Guardamos 10 cabañas por el cupo de tu plan');
        expect(html).toContain('Siguen en tu ficha 2 cabañas:');
        expect(html).toContain('Se guardaron 10 cabañas:');
    });

    it('reads which units are out of service (AC-16.17)', async () => {
        const { ownerId } = await ownerWithQueued({ target: { [COMPLEX]: 1 }, hours: -1 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        await getDb()
            .update(accommodationUnits)
            .set({ outOfService: true })
            .where(eq(accommodationUnits.id, published[0] ?? ''));

        await runJob();

        const { html } = await render((await mailsOf(ownerId, APPLIED))[0]);
        expect(html).not.toContain('Sigue en tu ficha');
        expect(html).toContain('no se ve, por estar fuera de servicio, 1 cabaña:');
        expect(html).toContain('La ficha no se ve mientras');
    });

    it('sent late, leaves out a unit that moved again', async () => {
        const { ownerId } = await ownerWithQueued({ target: { [COMPLEX]: 2 }, hours: -1 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        await runJob();
        await getDb()
            .update(accommodationUnits)
            .set({ status: 'PUBLISHED', storedAt: null })
            .where(eq(accommodationUnits.id, published[3] ?? ''));

        const { html } = await render((await mailsOf(ownerId, APPLIED))[0]);
        expect(html).toContain('Siguen en tu ficha 2 cabañas:');
        expect(html).toContain('Se guardó 1 cabaña:');

        await getDb()
            .update(accommodations)
            .set({ publicationStatus: 'UNPUBLISHED_BY_BILLING' })
            .where(eq(accommodations.ownerId, ownerId));
        const late = await render((await mailsOf(ownerId, APPLIED))[0]);
        expect(late.html).not.toContain('en tu ficha');
        expect(late.html).toContain('Ahora esta ficha no está publicada.');
    });

    it('with a choice, the step, the listener and a later recalculation send one', async () => {
        const { ownerId, changeId } = await ownerWithQueued({
            target: { [COMPLEX]: 2 },
            hours: -1
        });
        const { published } = await agedUnits({ ownerId, published: 4 });
        await setChange(changeId, { keepSelection: { [COMPLEX]: published.slice(2) } });

        await runJob();
        await expectStable(ownerId, advance);

        expect((await mailsOf(ownerId, APPLIED)).map(({ payload }) => payload)).toMatchObject([
            { families: [{ keptBy: 'CHOSEN' }] }
        ]);
    });

    it('rolls back with the change of the units', async () => {
        const { ownerId } = await ownerWithQueued({ target: { [COMPLEX]: 20 }, hours: 500 });
        await agedUnits({ ownerId, published: 4 });
        const ports = getListingPublicationPorts();
        await expect(
            recalculateCoverage({
                ...ports,
                unitOfWork: {
                    runLocked: (args, work) =>
                        ports.unitOfWork.runLocked(args, async (tx) => {
                            await work({ ...tx, readUnitLimit: async () => 1 });
                            throw new Error('rolled back');
                        })
                },
                userId: ownerId,
                vertical,
                correlationId: randomUUID()
            })
        ).rejects.toThrow('rolled back');
        expect(await inState(ownerId, 'PUBLISHED')).toHaveLength(4);
        expect(await mailsOf(ownerId, APPLIED)).toEqual([]);
    });

    it('losing the whole coverage, or a change of common listings, sends none', async () => {
        const { ownerId, subscriptionId } = await ownerWithQueued({
            target: { [LISTINGS]: 1 },
            hours: 500
        });
        await agedUnits({ ownerId, published: 2 });
        await getDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, subscriptionId));
        await getCoverageNotices().emitCoverageChanged({
            userId: ownerId,
            vertical,
            sourceType: 'SUBSCRIPTION',
            change: 'REMOVED'
        });
        await drainListingCoverageRecalculations();
        expect(await mailsOf(ownerId, APPLIED)).toEqual([]);

        const common = await ownerWithQueued({ target: { [LISTINGS]: 1 }, hours: -1 });
        const listings = await commonListings(common.ownerId, 3);
        expect(listings).toHaveLength(3);
        await runJob();
        expect(await mailsOf(common.ownerId, APPLIED)).toEqual([]);
    });

    it('shows the current names, and neither a deleted unit nor one of somebody else', async () => {
        const { ownerId } = await ownerWithQueued({ target: { [COMPLEX]: 1 }, hours: -1 });
        const { listingId, published } = await agedUnits({ ownerId, published: 4 });
        const [, renamed = '', deleted = ''] = published;
        await runJob();
        const [mail] = await mailsOf(ownerId, APPLIED);
        await getDb()
            .update(accommodationUnits)
            .set({ name: 'El <Algarrobo>' })
            .where(eq(accommodationUnits.id, renamed));
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: now })
            .where(eq(accommodationUnits.id, deleted));

        const { html, subject } = await render(mail);
        expect(subject).toBe('Guardamos 2 cabañas por el cupo de tu plan');
        expect(html).toContain('El &lt;Algarrobo&gt;');

        const { id: stranger } = await createOwner();
        await getDb()
            .update(accommodations)
            .set({ ownerId: stranger })
            .where(eq(accommodations.id, listingId));
        await expect(render(mail)).rejects.toBeInstanceOf(OutboxMailObsoleteError);
    });
});

describe('the reminder to choose', () => {
    it('goes out once within 72 hours, and says the day, the cap and what stays', async () => {
        const { ownerId, changeId } = await ownerWithQueued({
            target: { [COMPLEX]: 2 },
            hours: 71
        });
        await agedUnits({ ownerId, published: 12 });

        const dry = await runJob(true);
        expect(dry.details).toMatchObject({ unitReminders: { reminded: 1, failed: 0 } });
        expect(await mailsOf(ownerId, REMINDER)).toEqual([]);

        await runJob();
        advance();
        const second = await runJob();
        expect(second.details).toMatchObject({ unitReminders: { reminded: 0 } });

        const mails = await mailsOf(ownerId, REMINDER);
        expect(mails.map(({ payload }) => payload)).toEqual([{ scheduledChangeId: changeId }]);
        const { html } = await render(mails[0]);
        expect(html).toContain('13 de octubre de 2026 tu plan pasa a Down plan.');
        expect(html).toContain('hasta 2 cabañas, y hoy tenés 12.');
        expect(await inState(ownerId, 'PUBLISHED')).toHaveLength(12);
    });

    it.each([
        { title: 'at 73 hours', hours: 73, target: { [COMPLEX]: 2 } },
        { title: 'with nothing left over', hours: 71, target: { [COMPLEX]: 4 } },
        { title: 'when the plan covers none', hours: 71, target: { [LISTINGS]: 1 } },
        {
            title: 'with units chosen',
            hours: 71,
            target: { [COMPLEX]: 2 },
            keepSelection: { [COMPLEX]: ['one'] }
        },
        {
            title: 'when the owner confirmed none in particular',
            hours: 71,
            target: { [COMPLEX]: 2 },
            keepSelection: { [COMPLEX]: [] }
        }
    ])('is not queued $title', async ({ title: _title, ...change }) => {
        const { ownerId } = await ownerWithQueued(change);
        await agedUnits({ ownerId, published: 4 });
        await runJob();
        expect(await mailsOf(ownerId, REMINDER)).toEqual([]);
    });

    it('is not queued when only common listings are left over', async () => {
        const { ownerId } = await ownerWithQueued({
            target: { [LISTINGS]: 1, [COMPLEX]: 20 },
            hours: 71
        });
        await commonListings(ownerId, 3);
        await agedUnits({ ownerId, published: 2 });
        await runJob();
        expect(await mailsOf(ownerId, REMINDER)).toEqual([]);
    });

    it('one owner that fails does not stop the next', async () => {
        const first = await ownerWithQueued({ target: { [COMPLEX]: 2 }, hours: 10 });
        await agedUnits({ ownerId: first.ownerId, published: 4 });
        const second = await ownerWithQueued({ target: { [COMPLEX]: 2 }, hours: 20 });
        await agedUnits({ ownerId: second.ownerId, published: 4 });
        const { limitAfterPlanChange } = getListingAccessPorts();

        const summary = await sendUnitChoiceReminders(
            { dryRun: false },
            {
                clock: { now: () => now },
                limitAfterPlanChange: async (args) => {
                    if (args.userId === first.ownerId) throw new Error('unreadable limit');
                    return limitAfterPlanChange(args);
                }
            }
        );

        expect(summary).toEqual({ reminded: 1, nothingToChoose: 0, failed: 1 });
        expect(await mailsOf(first.ownerId, REMINDER)).toEqual([]);
        expect(await mailsOf(second.ownerId, REMINDER)).toHaveLength(1);
    });

    it('a choice for one limit leaves the reminder of the other', async () => {
        const { ownerId } = await ownerWithQueued({
            target: { [COMPLEX]: 1, [HOTEL]: 1 },
            hours: 71,
            keepSelection: { [COMPLEX]: [] }
        });
        await agedUnits({ ownerId, published: 2 });
        await agedUnits({ ownerId, published: 3, family: 'HOTEL' });
        await runJob();
        const { html } = await render((await mailsOf(ownerId, REMINDER))[0]);
        expect(html).toContain('hasta 1 habitación, y hoy tenés 3.');
        expect(html).not.toContain('cabaña');
    });

    it('is dropped on sending after the owner chose, undid the change, or it was applied', async () => {
        const { ownerId, changeId } = await ownerWithQueued({
            target: { [COMPLEX]: 2 },
            hours: 71
        });
        await agedUnits({ ownerId, published: 4 });
        await runJob();
        const [mail] = await mailsOf(ownerId, REMINDER);
        await expect(render(mail)).resolves.toBeDefined();

        await setChange(changeId, { keepSelection: { [COMPLEX]: [] } });
        await expect(render(mail)).rejects.toBeInstanceOf(OutboxMailObsoleteError);

        await setChange(changeId, { keepSelection: null });
        const before = now;
        advance(71);
        await expect(render(mail)).rejects.toBeInstanceOf(OutboxMailObsoleteError);

        now = before;
        await getDb()
            .delete(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.id, changeId));
        await expect(render(mail)).rejects.toBeInstanceOf(OutboxMailObsoleteError);
    });
});
