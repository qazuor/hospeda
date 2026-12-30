import { manualPaymentModel, users } from '@repo/db';
import { registerManualPayment } from '../../../../src/services/billing/subscription/register-manual-payment.service.js';
import { seedAgreement } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { noAddonPorts } from './agreement-cancel-fixtures.js';
import { agreementClock, recordingPorts, threeLines } from './agreement-lifecycle-fixtures.js';
import { staffActor, trackManualAgreement } from './agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './outbox-before-cancel-notice.js';

/** A first installment genuinely registered on March 20, with no provider link. */
export async function paidManualAgreement() {
    const db = getServiceTestDb();
    const f = await db.transaction((tx) =>
        seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            state: 'PENDING',
            amountMinor: 9000,
            lines: threeLines
        })
    );
    trackManualAgreement(f);
    const actor = staffActor();
    await db
        .insert(users)
        .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
    const clock = agreementClock(new Date('2027-03-20T15:00:00.000Z'));
    const recording = recordingPorts({
        provider: f.provider,
        clock,
        beforeCancelNotice: outboxBeforeCancelNotice()
    });
    const ports = { ...recording.ports, ...noAddonPorts };
    const installment = await db.transaction((tx) =>
        manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: f.payerId,
            periodStart: clock.now(),
            tx
        })
    );
    await registerManualPayment(
        { actor, subscriptionId: f.payerId, manualPaymentId: installment.id },
        { ...ports, agreementActivation: ports }
    );
    return { f, actor, clock, ports, installment };
}
