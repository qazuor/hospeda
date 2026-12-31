import { agreementModel, eq, getDb, subscriptions } from '@repo/db';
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
import { readAgreementActivationBlock } from './agreement-response-window';
import { evaluateAgreementAuthorize } from './evaluate-agreement-authorize';
import { readAgreementHowToPay } from './read-agreement-how-to-pay';
import { readAgreementOpenInstallment } from './read-agreement-open-installment';
import { wasAgreementPayerIssued } from './read-agreement-response.service';

const logger = createLogger('agreement-link-resolve');

/**
 * Resolve a bearer link in the shared precedence order. No locks, writes or provider calls.
 * Dead links expose no terms; blocked links expose no reasons. Infrastructure errors propagate.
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
    const manualFacts = facts.paymentMethod === 'MANUAL' ? await readManualLinkFacts(target) : {};
    const state = decideAgreementLinkState({ facts: { ...facts, ...manualFacts }, blocked });
    if (typeof state !== 'string')
        throw new ServiceError(
            ServiceErrorCode.GONE,
            'This payment link is no longer valid',
            { cause: state.gone },
            AGREEMENT_LINK_NO_LONGER_VALID
        );
    const db = getDb();
    let manual = {};
    if (state === 'MANUAL_PAYMENT_DUE') {
        const [payer] = target.livePayerId
            ? await db.select().from(subscriptions).where(eq(subscriptions.id, target.livePayerId))
            : [];
        const installment = await readAgreementOpenInstallment({ tx: db, payer: payer ?? null });
        if (!installment) {
            // Registration or abandonment may have closed the offer after the first read.
            const { facts: currentFacts } = await readAgreementLinkFacts(input);
            assertAgreementLinkAlive({ facts: currentFacts, now: input.now });
            throw new ServiceError(
                ServiceErrorCode.GONE,
                'This payment link is no longer valid',
                { cause: 'EXPIRED' },
                AGREEMENT_LINK_NO_LONGER_VALID
            );
        }
        manual = {
            dueAt: installment.dueAt,
            lastPayableDay: installment.lastPayableDay,
            howToPay: await readAgreementHowToPay({ tx: db })
        };
    }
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
        ...manual,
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

/** Whether a MANUAL offer is still waiting: never issued, or a title would refuse it today. */
async function readManualLinkFacts(target: { readonly versionId: string }) {
    const tx = getDb();
    const neverIssued = !(await wasAgreementPayerIssued({ tx, versionId: target.versionId }));
    const terms = await agreementModel.findVersionWithLines({ tx, versionId: target.versionId });
    const activationBlocked = terms
        ? (await readAgreementActivationBlock({ tx, terms })).blocked
        : false;
    return { neverIssued, activationBlocked };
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
