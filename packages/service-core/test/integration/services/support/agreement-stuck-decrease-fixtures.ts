/** A decrease the publish left `APPLYING`, for `apply`, `abandon` and the stale check. */
import * as db from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { vi } from 'vitest';
import { publishAgreementDecrease } from '../../../../src/services/billing/agreement/publish-agreement-decrease.service.js';
import { getServiceTestDb } from '../helpers.js';
import { mailsOf, staffActor } from './agreement-cancel-fixtures.js';
import { linkedAgreement } from './agreement-lifecycle-fixtures.js';
import { termsOf, versionsOf } from './agreement-publish-fixtures.js';

export const OLD = 900_000;
export const NEW = 600_000;
export const THIRD = 750_000;

/**
 * Publishes a decrease whose outcome stays unknown, with its MOT:27. `providerHolds` is what the
 * preapproval ends with: the old amount (nothing landed), the new one or a third one.
 */
export async function stuckDecrease(input: { readonly providerHolds?: number } = {}) {
    const held = input.providerHolds ?? OLD;
    const f = await linkedAgreement({ amountMinor: OLD });
    // Setup needed them off; the acts run against every measured lie.
    f.provider.restoreLie({ lie: 'M1' });
    f.provider.restoreLie({ lie: 'M8' });
    const actor = await staffActor();
    const terms = await termsOf(f.versionId, { amountMinor: NEW });
    const send = f.provider.changeAmount.bind(f.provider);
    const change = vi.spyOn(f.provider, 'changeAmount');
    change.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    const ports = { provider: f.provider, clock: f.clock };
    const { versionId } = await publishAgreementDecrease(
        { actor, agreementId: f.agreementId, terms },
        ports
    );
    if (held !== OLD)
        await send({
            authorizationId: f.authorizationId,
            amount: { amountMinor: held, currency: 'ARS' }
        });
    change.mockClear();
    const read = vi.spyOn(f.provider, 'readAuthorization');
    return { f, actor, ports, versionId, send, change, read };
}
export type StuckDecrease = Awaited<ReturnType<typeof stuckDecrease>>;

/** Runs `during` while the next provider read is in flight, and answers what it read before. */
export function duringNextRead(x: StuckDecrease, during: () => Promise<void>) {
    const real = x.f.provider.readAuthorization.bind(x.f.provider);
    x.read.mockRestore();
    const read = vi.spyOn(x.f.provider, 'readAuthorization');
    read.mockImplementationOnce(async (input) => {
        const answer = await real(input);
        await during();
        return answer;
    });
    return read;
}

/** A provider refusal or failure of a price change. */
export const changeFailure = (code: 'UNAVAILABLE' | 'REJECTED') =>
    new PaymentProviderError({ code, capability: 'changeAmount', message: 'injected' });

export const versionStatuses = async (x: StuckDecrease) =>
    (await versionsOf(x.f.agreementId)).map((version) => version.status);

export async function payerRow(x: StuckDecrease) {
    const [row] = await getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.id, x.f.payerId));
    return row;
}

export const priceMails = (x: StuckDecrease) =>
    mailsOf({ userId: x.f.userId, template: 'billing.agreement-price-decreased' });

/** Puts the payer in grace, as a rejected cycle would. */
export async function payerInGrace(x: StuckDecrease): Promise<void> {
    await getServiceTestDb()
        .update(db.subscriptions)
        .set({
            status: 'GRACE_PERIOD',
            graceStartedAt: x.f.clock.now(),
            graceEndsAt: x.f.clock.now()
        })
        .where(db.eq(db.subscriptions.id, x.f.payerId));
}

/** Ends the agreement row alone, leaving the version as it was. */
export async function endAgreementRow(x: StuckDecrease): Promise<void> {
    await getServiceTestDb()
        .update(db.agreements)
        .set({ status: 'ENDED', endedAt: x.f.clock.now(), endReason: 'STAFF_CANCELLED' })
        .where(db.eq(db.agreements.id, x.f.agreementId));
}

/** Another preapproval becomes the payer's. */
export async function relinkPayer(x: StuckDecrease): Promise<void> {
    await getServiceTestDb()
        .update(db.providerLinks)
        .set({ providerId: `other-${x.f.payerId}` })
        .where(db.eq(db.providerLinks.subscriptionId, x.f.payerId));
}

/** A database failure carrying query parameters, as the driver raises it. */
export const queryError = () =>
    Object.assign(new Error('update failed, params: secret-item'), {
        params: ['secret-item'],
        cause: { code: '23514' }
    });
