import { manualPaymentModel, referrals } from '@repo/db';
import { seedAgreement } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { staffActor } from './agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './outbox-before-cancel-notice.js';
import { insertUser, setReferralProgram } from './referral-fixtures.js';
import { noTouristVip } from './tourist-vip.js';

/** A fresh signed-up referral owned by the requested customer. */
export async function seedManualReferral(userId: string) {
    await setReferralProgram({ holdDays: 30 });
    const referrerUserId = await insertUser('manual-referrer');
    const [referral] = await getServiceTestDb()
        .insert(referrals)
        .values({ referrerUserId, refereeUserId: userId, code: 'ABCD2345', status: 'SIGNED_UP' })
        .returning();
    if (!referral) throw new Error('Referral fixture missing');
    return referral;
}

/** Offered manual payer and first installment, with production activation and referral ports. */
export async function manualReferralFixture() {
    const db = getServiceTestDb();
    const f = await db.transaction((tx) =>
        seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING' })
    );
    const now = new Date('2027-03-06T18:30:00.000Z');
    const installment = await db.transaction((tx) =>
        manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: f.payerId,
            periodStart: now,
            tx
        })
    );
    const actor = { ...staffActor(), id: await insertUser('manual-staff') };
    const referral = await seedManualReferral(f.userId);
    return {
        referral,
        input: { actor, subscriptionId: f.payerId, manualPaymentId: installment.id },
        ports: {
            clock: { now: () => now },
            agreementActivation: {
                provider: f.provider,
                beforeCancelNotice: outboxBeforeCancelNotice(),
                touristVipInheritance: noTouristVip
            }
        }
    };
}
