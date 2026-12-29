import { agreementModel, getDb } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type AgreementLinkResolveResponse,
    AgreementLinkResolveResponseSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import { decideAgreementLinkState } from './agreement-link-precedence';
import {
    AGREEMENT_LINK_NO_LONGER_VALID,
    assertAgreementLinkAlive,
    readAgreementLinkFacts
} from './agreement-link-resolution';
import { evaluateAgreementAuthorize } from './evaluate-agreement-authorize';

const logger = createLogger('agreement-link-resolve');

/**
 * Resolve a bearer link in the shared precedence order. No locks, writes or provider calls.
 * Dead and blocked links expose no agreement data; infrastructure errors are never BLOCKED.
 */
export async function resolveAgreementLink(input: {
    readonly token: string;
    readonly now: Date;
}): Promise<AgreementLinkResolveResponse> {
    // Minted tokens have 43 base64url characters. Reject pathological input before any DB work.
    if (!/^[A-Za-z0-9_-]{43}$/.test(input.token))
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Payment link not found');
    const { facts, target } = await readAgreementLinkFacts(input);
    assertAgreementLinkAlive({ facts, now: input.now });
    if (!target) throw new Error('Live agreement link has no target');
    let blocked = false;
    if (facts.paymentMethod === 'CARD') {
        const verdict = await evaluateLiveLink({ input, target });
        blocked = !verdict.allowed;
        if (!verdict.allowed)
            logger.info(
                { agreementId: target.agreementId, reason: verdict.reason },
                'Agreement link authorization blocked'
            );
    }
    const state = decideAgreementLinkState({ facts, blocked });
    if (typeof state !== 'string')
        throw new ServiceError(
            ServiceErrorCode.GONE,
            'This payment link is no longer valid',
            { cause: state.gone },
            AGREEMENT_LINK_NO_LONGER_VALID
        );
    if (state === 'BLOCKED') return { state };
    // A4b.18 supplies installment data; do not invent payment instructions before that leaf.
    if (state === 'MANUAL_PAYMENT_DUE')
        throw new Error('Manual agreement payment data is unavailable');
    const db = getDb();
    const terms = await agreementModel.findVersionWithLines({
        tx: db,
        versionId: target.versionId
    });
    if (!terms || !facts.link) throw new Error('Live agreement link terms are missing');
    const complements = await agreementModel.findComplements({
        tx: db,
        planVersionIds: terms.lines.map(({ planVersionId }) => planVersionId)
    });
    return AgreementLinkResolveResponseSchema.parse({
        state,
        customerTradeName: terms.agreement.tradeName,
        lines: terms.lines.map(({ vertical, planName, planVersionId }) => ({
            vertical,
            planName,
            complements: complements
                .filter((row) => row.planVersionId === planVersionId)
                .map(({ slug, name, quantity }) => ({ slug, name, quantity }))
        })),
        items: terms.items.map(({ text }) => text),
        amountMinor: terms.version.amountMinor,
        currency: terms.version.currency,
        cycle: terms.version.cycle,
        linkExpiresAt: facts.link.expiresAt.toISOString()
    });
}

/** A concurrently closed offer must still use the link's public 404/410 precedence. */
async function evaluateLiveLink({
    input,
    target
}: {
    readonly input: { readonly token: string; readonly now: Date };
    readonly target: { readonly agreementId: string; readonly versionId: string };
}) {
    try {
        return await evaluateAgreementAuthorize(target);
    } catch (error) {
        if (
            error instanceof ServiceError &&
            (error.code === ServiceErrorCode.NOT_FOUND ||
                error.reason === 'AGREEMENT_NOT_LIVE' ||
                error.reason === 'AGREEMENT_VERSION_NOT_OFFERED')
        ) {
            const { facts } = await readAgreementLinkFacts(input);
            assertAgreementLinkAlive({ facts, now: input.now });
        }
        throw error;
    }
}
