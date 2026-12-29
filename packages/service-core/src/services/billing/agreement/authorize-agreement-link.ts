/**
 * The signed link as the way into an authorization (HOS-3362, "Authorization flow", LINK path,
 * AC-4.14, AC-4.17). Rows 1 to 6 come from the same readers resolve uses, so both agree.
 *
 * The token is a secret: nothing here logs it or puts it in an error.
 */

import type { DrizzleClient } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import {
    type AgreementLinkTarget,
    assertAgreementLinkAlive,
    readAgreementLinkFacts
} from './agreement-link-resolution';

/** The link a LINK authorization arrives with, and the clock its expiry is read on. */
export interface AgreementLinkAccess {
    readonly token: string;
    readonly now: () => Date;
}

/**
 * Reads a token and refuses a dead one (rows 1 to 6). Called before anything else, again inside
 * the claim transaction right after its locks, and to translate a refusal.
 *
 * @param input.tx - The authorize transaction; without it the committed state is read
 * @returns What the live link points at
 * @throws {ServiceError} 404 `NOT_FOUND` or 410 `GONE` of the matching row
 */
export async function readLiveAgreementLink(input: {
    readonly tx?: DrizzleClient;
    readonly link: AgreementLinkAccess;
}): Promise<AgreementLinkTarget> {
    const now = input.link.now();
    const { facts, target } = await readAgreementLinkFacts({
        token: input.link.token,
        now,
        ...(input.tx ? { tx: input.tx } : {})
    });
    assertAgreementLinkAlive({ facts, now });
    if (!target) throw new Error('Live agreement link has no target');
    return target;
}

/**
 * What a refusal becomes for the holder of a link. A link that died in the meantime answers its
 * own 404/410, so a closed offer never surfaces as `AGREEMENT_VERSION_NOT_OFFERED` or
 * `AGREEMENT_NOT_LIVE`. Any other refusal keeps its code and reason and loses its details,
 * which name the customer's other billing (D21). Non-domain errors pass through untouched.
 *
 * @throws Always
 */
export async function refuseOnAgreementLink(input: {
    readonly error: unknown;
    readonly link: AgreementLinkAccess;
}): Promise<never> {
    const { error } = input;
    if (!(error instanceof ServiceError)) throw error;
    await readLiveAgreementLink({ link: input.link });
    if (error.code === ServiceErrorCode.GONE || error.details === undefined) throw error;
    throw new ServiceError(error.code, error.message, undefined, error.reason);
}
