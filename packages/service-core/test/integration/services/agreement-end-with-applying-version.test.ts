/** HOS-3398 (A4.9, AC-6.9): an agreement ends while a price decrease is still `APPLYING`. */
import * as db from '@repo/db';
import type { NoticeDelivery } from '@repo/payments';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createProviderNoticeMirrorDelegates } from '../../../src/services/billing/notice/provider-notice-delegates.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    addApplyingVersion,
    marksOf,
    versionEvents
} from './support/agreement-applying-fixtures.js';
import { endableAgreement, staffActor } from './support/agreement-cancel-fixtures.js';
import { seedSystemUser } from './support/agreement-end-fixtures.js';
import {
    creditedCharge,
    rejectedCycle,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { versionsOf } from './support/agreement-publish-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

beforeAll(async () => seedSystemUser(getServiceTestDb()));
afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const OLD = 900_000;
const NEW = 600_000;

type Agreement = Awaited<ReturnType<typeof endableAgreement>>['f'];

const applyingFor = (f: Agreement) =>
    addApplyingVersion({ ...f, amountMinor: NEW, createdAt: f.clock.now() });

async function expectFailedByAg4(
    f: Agreement,
    applyingId: string,
    actor: { readonly type: 'admin' | 'job'; readonly id: string }
) {
    const versions = await versionsOf(f.agreementId);
    expect(versions.map((version) => version.status)).toEqual(['ENDED', 'FAILED']);
    expect(versions[1]?.closedAt).toEqual(f.clock.now());
    const events = await versionEvents(applyingId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
        eventType: 'agreement_version.failed',
        reason: 'AV7',
        actorType: actor.type,
        actorId: actor.id,
        changes: [{ field: 'agreement_version.status', old: 'APPLYING', new: 'FAILED' }]
    });
    const marks = await marksOf(f.payerId, 'VERSION_DE_ACUERDO_SIN_APLICAR');
    expect(marks).toMatchObject([{ liftedBy: actor.id }]);
    expect(marks[0]?.liftedAt).toEqual(f.clock.now());
}

const system = { type: 'job' as const, id: db.SYSTEM_USER_ID };

describe('AC-6.9 the APPLYING version of an agreement that ends', () => {
    it('fails at S12, once, attributed to the system', async () => {
        const { f } = await endableAgreement({ amountMinor: OLD });
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'CANCEL_SCHEDULED', serviceEndsAt: f.clock.now() })
            .where(db.inArray(db.subscriptions.id, [f.payerId, ...f.childIds]));
        const applyingId = await applyingFor(f);
        const end = () =>
            getServiceTestDb().transaction((tx) =>
                serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: f.clock.now() })
            );

        await end();
        await end();

        await expectFailedByAg4(f, applyingId, system);
    });

    it('fails at S16, attributed to the system', async () => {
        const a = await rejectedCycle({
            paid: false,
            amountMinor: OLD,
            beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
        });
        const applyingId = await applyingFor(a.f);

        await a.notice();

        await expectFailedByAg4(a.f, applyingId, system);
    });

    it('fails when the provider cancellation is mirrored', async () => {
        const a = await endableAgreement({ promptNotices: true, amountMinor: OLD });
        const { f } = a;
        await creditedCharge(f, a.ports);
        f.clock.advance({ ms: DAY_MS });
        const applyingId = await applyingFor(f);
        f.provider.takeDeliveries();
        await f.provider.cancel({ authorizationId: f.authorizationId });
        let delivery: NoticeDelivery | undefined;
        for (const candidate of f.provider.takeDeliveries().deliveries)
            if ((await f.provider.decodeNotice(candidate)).resourceKind === 'authorization')
                delivery = candidate;
        if (!delivery) throw new Error('The provider sent no authorization notice');
        const ports = { ...a.ports, payments: creditedPaymentsFromLedger };

        await processProviderNotice(
            { channel: 'WEBHOOKS', delivery },
            { ...ports, delegates: createProviderNoticeMirrorDelegates(ports) }
        );

        await expectFailedByAg4(f, applyingId, system);
    });

    it('fails at S36, attributed to the staff member who revoked', async () => {
        const a = await endableAgreement({ amountMinor: OLD });
        const { f } = a;
        await creditedCharge(f, a.ports);
        f.clock.advance({ ms: DAY_MS });
        const applyingId = await applyingFor(f);
        const actor = await staffActor();

        await revokeSubscription({ actor, subscriptionId: f.payerId }, a.ports);

        await expectFailedByAg4(f, applyingId, { type: 'admin', id: actor.id });
    });
});
