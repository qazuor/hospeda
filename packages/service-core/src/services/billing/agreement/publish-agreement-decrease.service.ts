import type { Clock } from '@repo/billing-verticals-contract';
import {
    agreementBlockersReads,
    agreementModel,
    agreements,
    type DrizzleClient,
    eq,
    getDb,
    reconciliationInventoryModel
} from '@repo/db';
import type { PaymentProvider } from '@repo/payments';
import { type AgreementVersionTerms, ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError } from '../../../types';
import { readAgreementDefaults } from '../../platformSettings/agreement-settings.reader';
import { recordAmountMutationDecided } from '../reconciliation/sweep/comparisons/amount-mutation-decision.ts';
import {
    agreementChangeRequiresNewAgreement,
    agreementNotLive,
    agreementPayerNotActive,
    agreementProviderRejectedAmount,
    agreementVersionChangeInProgress,
    agreementVersionNoChange,
    agreementVersionNotApplying
} from './agreement-errors.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { readAgreementForVersionAct } from './assert-agreement-version-actor.ts';
import {
    assertAgreementDecreaseValid,
    classifyAgreementVersionChange
} from './classify-agreement-version-change.ts';
import { confirmAgreementAmount } from './confirm-agreement-amount.ts';
import { mapAgreementQueryError } from './map-agreement-query-error';
import { readAgreementVersionTerms } from './read-agreement-version-terms.ts';
import { settleAgreementAmountConfirmation } from './settle-agreement-amount-confirmation.ts';

/** Provider and clock of a decrease. */
export interface AgreementDecreasePorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
}

/** 201 once the provider shows the new amount; 202 while that is unknown (AC-8.14). */
export type AgreementDecreaseResult = {
    readonly versionId: string;
    readonly changeKind: 'DECREASE';
} & (
    | { readonly httpStatus: 201; readonly applied: true; readonly status: 'ACTIVE' }
    | { readonly httpStatus: 202; readonly applied: false; readonly status: 'APPLYING' }
);

/** What the first transaction committed, and the provider call it left to make. */
interface PublishedDecrease {
    readonly versionId: string;
    readonly payerId: string;
    readonly authorizationId: string;
}

async function readAgreementStatus(input: { tx: DrizzleClient; agreementId: string }) {
    const [row] = await input.tx
        .select({ status: agreements.status })
        .from(agreements)
        .where(eq(agreements.id, input.agreementId));
    return row?.status;
}

/** Tx 1: every check, then the `APPLYING` version and its amount decision. */
async function insertApplyingVersion(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly actor: Actor;
    readonly terms: AgreementVersionTerms;
    readonly now: Date;
}): Promise<PublishedDecrease> {
    const { tx, agreementId, actor, terms, now } = input;
    await lockAgreementScope({ tx, agreementId });
    const versions = await agreementModel.findVersions({ tx, agreementId });
    const active = versions.find((version) => version.status === 'ACTIVE');
    if ((await readAgreementStatus({ tx, agreementId })) !== 'ACTIVE' || !active)
        throw agreementNotLive();
    const change = classifyAgreementVersionChange({
        current: await readAgreementVersionTerms({ tx, versionId: active.id }),
        next: terms
    });
    if (change === 'NEW_AGREEMENT') throw agreementChangeRequiresNewAgreement();
    if (change === 'NO_CHANGE') throw agreementVersionNoChange();
    // The MANUAL decrease is one local transaction of its own (HOS-2211 A4b.21), which must
    // call `enqueueAgreementPriceDecreasedNotice` when it arrives.
    if (terms.paymentMethod === 'MANUAL')
        throw new ServiceError(
            ServiceErrorCode.NOT_IMPLEMENTED,
            'Lowering the price of a MANUAL agreement is not available yet'
        );
    const { maxChargeMinor } = await readAgreementDefaults({ tx });
    assertAgreementDecreaseValid({ next: terms, maxChargeMinor });
    const payerId = await agreementBlockersReads.findLivePayerIdForVersion({
        versionId: active.id,
        tx
    });
    const locked = payerId
        ? await reconciliationInventoryModel.lockSubscriptionForLink({
              subscriptionId: payerId,
              tx
          })
        : null;
    if (locked?.subscription.status !== 'ACTIVE') throw agreementPayerNotActive();
    if (versions.some((version) => version.status === 'APPLYING'))
        throw agreementVersionChangeInProgress();
    if (!locked.providerLink) throw new Error('Active CARD agreement payer has no authorization');
    const { versionId } = await agreementModel.insertVersion({
        tx,
        agreementId,
        versionNumber: Math.max(...versions.map((version) => version.versionNumber)) + 1,
        changeKind: 'DECREASE',
        status: 'APPLYING',
        createdBy: actor.id,
        now,
        terms
    });
    await recordAmountMutationDecided({
        tx,
        subscriptionId: locked.subscription.id,
        transition: 'S53',
        decidedAt: now,
        actor: { type: 'admin', id: actor.id },
        correlationId: crypto.randomUUID(),
        changes: [{ field: 'agreement_version_id', new: versionId }]
    });
    return {
        versionId,
        payerId: locked.subscription.id,
        authorizationId: locked.providerLink.providerId
    };
}

/**
 * Lowers the price of an `ACTIVE` CARD agreement (HOS-3379, AC-8.1, AC-8.13, AC-8.14, AC-8.18).
 *
 * The first transaction commits the `APPLYING` version before the provider is called, so a process
 * that dies leaves it to be settled by `apply`, `abandon` or the daily check. The provider is
 * called without any lock, and the second transaction re-checks what it relies on.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.agreementId - The agreement
 * @param input.terms - The terms in force with a lower amount (and, optionally, other grace days)
 * @param ports - Provider and clock
 * @returns 201 `ACTIVE` when confirmed; 202 `APPLYING` when the outcome is unknown
 * @throws {ServiceError} 403, 404; 409 `AGREEMENT_NOT_LIVE`,
 *   `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`, `AGREEMENT_PAYER_NOT_ACTIVE`,
 *   `AGREEMENT_VERSION_CHANGE_IN_PROGRESS` or `AGREEMENT_VERSION_NOT_APPLYING`; 422
 *   `AGREEMENT_VERSION_NO_CHANGE`, an amount or grace problem or
 *   `AGREEMENT_PROVIDER_REJECTED_AMOUNT`; `NOT_IMPLEMENTED` for a MANUAL decrease
 */
export async function publishAgreementDecrease(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly terms: AgreementVersionTerms;
    },
    ports: AgreementDecreasePorts
): Promise<AgreementDecreaseResult> {
    const { actor, agreementId } = input;
    const db = getDb();
    const { terms } = await readAgreementForVersionAct({ ...input, db });
    // The version's free items travel as query parameters: a raw database error must not leave.
    const published = await db
        .transaction((tx) =>
            insertApplyingVersion({ tx, agreementId, actor, terms, now: ports.clock.now() })
        )
        .catch((error: unknown) => mapAgreementQueryError(error));
    const { versionId } = published;
    const confirmation = await confirmAgreementAmount(
        {
            authorizationId: published.authorizationId,
            payerSubscriptionId: published.payerId,
            amountMinor: terms.amountMinor
        },
        ports
    );
    // Tx 2, after the provider answered (AC-8.18).
    const settled = await db.transaction((tx) =>
        settleAgreementAmountConfirmation({
            tx,
            agreementId,
            versionId,
            payerId: published.payerId,
            actor: { type: 'admin', id: actor.id },
            confirmation,
            now: ports.clock.now()
        })
    );
    if (settled !== 'SETTLED') throw agreementVersionNotApplying();
    if (confirmation.outcome === 'REFUSED') throw agreementProviderRejectedAmount({ versionId });
    const answer = { versionId, changeKind: 'DECREASE' as const };
    return confirmation.outcome === 'CONFIRMED'
        ? { ...answer, httpStatus: 201, applied: true, status: 'ACTIVE' }
        : { ...answer, httpStatus: 202, applied: false, status: 'APPLYING' };
}
