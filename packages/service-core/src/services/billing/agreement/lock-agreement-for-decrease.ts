import { agreementModel, agreements, type DrizzleClient, eq } from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import type { Actor } from '../../../types';
import {
    agreementChangeRequiresNewAgreement,
    agreementNotLive,
    agreementVersionNoChange
} from './agreement-errors.ts';
import { lockAgreementScope } from './agreement-scope-lock.ts';
import { assertNotOwnAgreement } from './assert-agreement-staff-access';
import { classifyAgreementVersionChange } from './classify-agreement-version-change.ts';
import { readAgreementVersionTerms } from './read-agreement-version-terms.ts';

/**
 * The first half of a price decrease, CARD or MANUAL: the agreement and version locks, a live
 * agreement and terms that only lower the price (AC-8.3, AC-8.10, AC-12.42).
 *
 * @returns Every version under the lock and the one in force
 * @throws {ServiceError} 409 `AGREEMENT_NOT_LIVE` or
 *   `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT`; 422 `AGREEMENT_VERSION_NO_CHANGE`
 */
export async function lockAgreementForDecrease(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly terms: AgreementVersionTerms;
    readonly actor: Actor;
}) {
    const { tx, agreementId, terms } = input;
    await lockAgreementScope({ tx, agreementId });
    const versions = await agreementModel.findVersions({ tx, agreementId });
    const active = versions.find((version) => version.status === 'ACTIVE');
    const [agreement] = await tx
        .select({ status: agreements.status, customerUserId: agreements.customerUserId })
        .from(agreements)
        .where(eq(agreements.id, agreementId));
    if (agreement)
        assertNotOwnAgreement({ actor: input.actor, customerUserId: agreement.customerUserId });
    if (agreement?.status !== 'ACTIVE' || !active) throw agreementNotLive();
    const change = classifyAgreementVersionChange({
        current: await readAgreementVersionTerms({ tx, versionId: active.id }),
        next: terms
    });
    if (change === 'NEW_AGREEMENT') throw agreementChangeRequiresNewAgreement();
    if (change === 'NO_CHANGE') throw agreementVersionNoChange();
    return { versions, active };
}
