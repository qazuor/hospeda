/**
 * HOS-4522: revoking a grant ends the addons its beneficiary PAYS when no plan holds them any
 * more, and the preview lists exactly those. The grant here never titled them
 * (`includesAddons: false`), which is the case that kept renewing in staging.
 */
import {
    addonInstances,
    type DrizzleClient,
    emailOutbox,
    eq,
    payments,
    reconciliationMarkPayments,
    reconciliationMarks,
    sql,
    subscriptions,
    trials
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { previewPermanentGrantRevocation } from '../../../src/services/billing/grant/permanent-grant-preview.js';
import { revokePermanentGrant } from '../../../src/services/billing/grant/permanent-grant-revoke.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { addonFactSpy } from './support/addon-fact-subject.js';
import { seedComplementCharge } from './support/addon-orphan-fixtures.js';
import { trialFixture } from './support/addon-purchase-fixtures.js';
import { grantSignerActor } from './support/permanent-grant-fixtures.js';
import { revokeNow } from './support/permanent-grant-revoke-fixtures.js';
import {
    createScopeRevokeScenario,
    retireScopeRevokeScenarios
} from './support/permanent-grant-revoke-scope-fixtures.js';

const trialUserIds: string[] = [];
const chargedComplementIds: string[] = [];

afterAll(closeServiceTestPool);
afterEach(async () => {
    const db = getServiceTestDb();
    // `trial` refuses deletes by trigger; this worker's database is disposable.
    for (const userId of trialUserIds.splice(0))
        await db.transaction(async (tx) => {
            await tx.execute(sql`SET LOCAL session_replication_role = replica`);
            await tx.delete(trials).where(eq(trials.userId, userId));
        });
    for (const subscriptionId of chargedComplementIds.splice(0)) {
        const marks = await db
            .select({ id: reconciliationMarks.id })
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, subscriptionId));
        for (const { id } of marks)
            await db
                .delete(reconciliationMarkPayments)
                .where(eq(reconciliationMarkPayments.markId, id));
        await db.delete(payments).where(eq(payments.subscriptionId, subscriptionId));
    }
    await retireScopeRevokeScenarios();
});

type Scenario = Awaited<ReturnType<typeof createScopeRevokeScenario>>;

async function stateOf(s: Scenario) {
    const db = getServiceTestDb();
    const [instance] = await db
        .select({ status: addonInstances.status, titleAnchorId: addonInstances.titleAnchorId })
        .from(addonInstances)
        .where(eq(addonInstances.id, s.addon.instanceId));
    const [complement] = await db
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, s.addon.complementId));
    return { instance, complement: complement?.status };
}

function providerCancels(s: Scenario) {
    return s.cancel.mock.calls.filter(([call]) => call.authorizationId === s.addon.authorizationId)
        .length;
}

const previewOf = (s: Scenario, ports = s.ports) =>
    previewPermanentGrantRevocation(
        { permanentGrantId: s.grant.permanentGrantId, actor: grantSignerActor(s.signerId) },
        ports
    );

async function previewIds(s: Scenario, ports = s.ports) {
    const preview = await previewOf(s, ports);
    return preview.addonsTurnedOff.map(({ addonInstanceId }) => addonInstanceId);
}

const revoke = (s: Scenario, ports: Parameters<typeof revokePermanentGrant>[1] = s.ports) =>
    revokePermanentGrant(
        {
            permanentGrantId: s.grant.permanentGrantId,
            reason: 'orphan revocation',
            actor: grantSignerActor(s.signerId)
        },
        ports
    );

describe('HOS-4522 — revoking a grant ends the paid addons left without a plan', () => {
    it.each([
        'LISTING',
        'VERTICAL_SUBSCRIPTION',
        'USER'
    ] as const)('%s: previewed, cancelled here and at the provider, and mailed', async (scopeType) => {
        // Arrange
        const s = await createScopeRevokeScenario({ scopeType, includesAddons: false });
        expect(await stateOf(s)).toEqual({
            instance: { status: 'ACTIVE', titleAnchorId: null },
            complement: 'ACTIVE'
        });
        expect(providerCancels(s)).toBe(0);
        const spy = addonFactSpy();

        // Act
        const { stoppedSubscriptionIds } = await previewOf(s);
        const previewed = await previewIds(s);
        const afterPreview = await stateOf(s);
        const result = await revoke(s, { ...s.ports, billingFacts: spy.sink });

        // Assert
        expect(previewed).toEqual([s.addon.instanceId]);
        // The one the owner pays: the charge the act really stops (HOS-4576).
        expect(stoppedSubscriptionIds).toEqual([s.addon.complementId]);
        expect(afterPreview.instance?.status).toBe('ACTIVE');
        expect(result.cancelledAddonInstanceIds).toEqual(previewed);
        expect(await stateOf(s)).toMatchObject({
            instance: { status: 'CANCELLED' },
            complement: 'CANCELLED'
        });
        expect(providerCancels(s)).toBe(1);
        const mails = await getServiceTestDb()
            .select({ template: emailOutbox.template })
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, s.userId));
        expect(mails.filter(({ template }) => template === 'billing.addon-cancelled')).toHaveLength(
            1
        );
        expect(spy.addonFacts()).toMatchObject([
            { kind: 'ADDON_CANCELLED', path: 'GRANT_REVOKED', actorKind: 'ADMIN' }
        ]);
    });

    it('opens the revocation mark for a period already charged, without refunding', async () => {
        const s = await createScopeRevokeScenario({ scopeType: 'USER', includesAddons: false });
        const db = getServiceTestDb();
        await seedComplementCharge(db as unknown as DrizzleClient, {
            subscriptionId: s.addon.complementId,
            factAt: new Date(revokeNow.getTime() - 5 * 86_400_000)
        });
        chargedComplementIds.push(s.addon.complementId);
        await revoke(s);
        const marks = await db
            .select({ reason: reconciliationMarks.reason })
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, s.addon.complementId));
        expect(marks).toEqual([{ reason: 'COMPLEMENTO_CON_PERIODO_COBRADO_POR_REVOCACION' }]);
    });

    it('keeps an addon that a paid plan in another compatible vertical holds', async () => {
        const s = await createScopeRevokeScenario({
            scopeType: 'USER',
            includesAddons: false,
            withPayingPrincipalIn: VerticalEnum.VENUE
        });
        expect(await previewIds(s)).toEqual([]);
        expect((await revoke(s)).cancelledAddonInstanceIds).toEqual([]);
        expect(await stateOf(s)).toMatchObject({
            instance: { status: 'ACTIVE' },
            complement: 'ACTIVE'
        });
        expect(providerCancels(s)).toBe(0);
    });

    it('keeps an addon that a running trial in another compatible vertical holds', async () => {
        const s = await createScopeRevokeScenario({ scopeType: 'USER', includesAddons: false });
        trialUserIds.push(s.userId);
        await trialFixture({ ownerId: s.userId, vertical: VerticalEnum.VENUE });
        expect(await previewIds(s)).toEqual([]);
        expect((await revoke(s)).cancelledAddonInstanceIds).toEqual([]);
        expect((await stateOf(s)).instance?.status).toBe('ACTIVE');
    });

    it('ends an addon whose checkout was still waiting for authorization', async () => {
        const s = await createScopeRevokeScenario({ scopeType: 'USER', includesAddons: false });
        const db = getServiceTestDb();
        await db
            .update(addonInstances)
            .set({ status: 'PENDING_AUTHORIZATION' })
            .where(eq(addonInstances.id, s.addon.instanceId));
        await db
            .update(subscriptions)
            .set({ status: 'PENDING_AUTHORIZATION' })
            .where(eq(subscriptions.id, s.addon.complementId));
        expect(await previewIds(s)).toEqual([s.addon.instanceId]);
        await revoke(s);
        expect(await stateOf(s)).toMatchObject({
            instance: { status: 'CANCELLED' },
            complement: 'CANCELLED'
        });
        expect(providerCancels(s)).toBe(1);
    });

    it('keeps an addon while a plan checkout in another compatible vertical is open', async () => {
        const s = await createScopeRevokeScenario({
            scopeType: 'USER',
            includesAddons: false,
            withPayingPrincipalIn: VerticalEnum.VENUE
        });
        if (!s.payingPrincipalId) throw new Error('principal fixture missing');
        const db = getServiceTestDb();
        await db.delete(payments).where(eq(payments.subscriptionId, s.payingPrincipalId));
        await db
            .update(subscriptions)
            .set({ status: 'PENDING_AUTHORIZATION' })
            .where(eq(subscriptions.id, s.payingPrincipalId));
        expect(await previewIds(s)).toEqual([]);
        expect((await revoke(s)).cancelledAddonInstanceIds).toEqual([]);
        expect((await stateOf(s)).instance?.status).toBe('ACTIVE');
    });

    it('a paid addon on a deleted listing is skipped and never blocks the revocation', async () => {
        const s = await createScopeRevokeScenario({ scopeType: 'LISTING', includesAddons: false });
        const ports = {
            ...s.ports,
            orphanhood: {
                ...s.ports.orphanhood,
                listing: async () => {
                    throw Object.assign(new Error('gone'), { name: 'ListingNotFoundError' });
                }
            }
        };
        expect(await previewIds(s, ports)).toEqual([]);
        expect((await revoke(s, ports)).cancelledAddonInstanceIds).toEqual([]);
        expect((await stateOf(s)).instance?.status).toBe('ACTIVE');
    });
});
