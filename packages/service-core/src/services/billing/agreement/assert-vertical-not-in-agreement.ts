import type { DrizzleClient } from '@repo/db';
import { verticalInAgreement } from './agreement-errors.ts';
import { findLiveAgreementChild } from './live-agreement-child-reads.ts';

/**
 * Refuses to start an ordinary commitment in a vertical a live agreement covers (AC-7.6): the
 * customer would pay twice for the same vertical. The child counts from its birth, so a pending
 * agreement refuses too. It gives the typed reason early; what holds against a simultaneous
 * agreement is the unique index on the vertical's commitment.
 *
 * @param input.userId - The account that would hold the new commitment
 * @param input.vertical - The vertical being bought
 * @param input.tx - The caller's transaction, when it has one
 * @throws {ServiceError} 409 `VERTICAL_IN_AGREEMENT` when the vertical has a live agreement child
 */
export async function assertVerticalNotInAgreement(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly tx?: DrizzleClient;
}): Promise<void> {
    if (await findLiveAgreementChild(input)) throw verticalInAgreement();
}
