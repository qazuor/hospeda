import {
    agreementModel,
    agreementResponseStates,
    agreements,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutbox,
    emailOutboxModel,
    eq,
    getDb
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { AgreementVersionTermsSchema, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import { agreementNotFound, agreementVersionNotOffered } from './agreement-errors';
import { lockAgreementScope } from './agreement-scope-lock';
import { checkAgreementAuthorizable } from './evaluate-agreement-authorize';
import { lockCustomerRow } from './lock-customer-row';
import { readCustomerOpenAgreements } from './read-customer-open-agreements';
import { validateAgreementTerms } from './validate-agreement-terms';

const logger = createLogger('billing-agreement-response');

/** Genuine-session identity, supplied only by the authenticated server composition. */
export interface AgreementResponseActor {
    readonly userId: string;
    readonly impersonated: boolean;
}

/** Permission-based staff recipients, resolved by the authentication composition. */
export interface AgreementResponsePorts {
    readonly now: () => Date;
    readonly recipients: (input: {
        readonly tx: DrizzleClient;
        readonly createdBy: string;
    }) => Promise<
        readonly {
            readonly userId: string;
            readonly email: string;
            readonly locale: 'es' | 'en' | 'pt';
        }[]
    >;
}

/** Refuse impersonation before any input validation or agreement lookup. */
export function assertAgreementResponseActor(actor: AgreementResponseActor): void {
    if (!actor.userId)
        throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
    if (actor.impersonated)
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Impersonated response is not allowed');
}

/** Serialize response commands using the customer, agreement and version lock order. */
export async function withAgreementResponse<T>(
    input: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly actor: AgreementResponseActor;
    },
    work: (input: {
        readonly tx: DrizzleClient;
        readonly terms: NonNullable<
            Awaited<ReturnType<typeof agreementModel.findVersionWithLines>>
        >;
    }) => Promise<T>
): Promise<T> {
    return getDb()
        .transaction(async (tx) => {
            await lockCustomerRow({ tx, userId: input.actor.userId });
            const [owned] = await tx
                .select()
                .from(agreements)
                .where(eq(agreements.id, input.agreementId));
            if (!owned || owned.customerUserId !== input.actor.userId) throw agreementNotFound();
            await lockAgreementScope({ tx, agreementId: owned.id });
            const terms = await agreementModel.findVersionWithLines({
                tx,
                versionId: input.versionId
            });
            if (!terms || terms.agreement.id !== owned.id) throw agreementVersionNotOffered();
            return work({ tx, terms });
        })
        .catch((error: unknown) => {
            if (error instanceof ServiceError) throw error;
            // Driver errors may carry SQL parameters, including the customer's free text,
            // so neither the message nor the error itself is logged.
            const cause = extractPostgresErrorCause(error);
            logger.error(
                {
                    agreementId: input.agreementId,
                    versionId: input.versionId,
                    errorName: error instanceof Error ? error.name : typeof error,
                    sqlstate: cause?.code,
                    constraint: cause?.constraint,
                    table: cause?.table
                },
                'Agreement response could not be saved'
            );
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Agreement response could not be saved'
            );
        });
}

/** Validate an outstanding version without treating an absent response-state row as acceptance. */
export async function prepareAgreementResponse(input: {
    readonly tx: DrizzleClient;
    readonly terms: NonNullable<Awaited<ReturnType<typeof agreementModel.findVersionWithLines>>>;
    readonly now: Date;
}): Promise<void> {
    const { tx, terms, now } = input;
    if (
        terms.agreement.status !== 'OFFERED' ||
        terms.version.status !== 'OFFERED' ||
        terms.version.changeKind !== 'INITIAL'
    ) {
        throw agreementVersionNotOffered();
    }
    const [state] = await tx
        .select()
        .from(agreementResponseStates)
        .where(eq(agreementResponseStates.agreementVersionId, terms.version.id));
    if (state?.exitRequestedAt)
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Response is closing',
            undefined,
            'AGREEMENT_RESPONSE_CLOSING'
        );
    if (state?.responseExpiresAt && state.responseExpiresAt <= now) {
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Offer expired',
            undefined,
            'AGREEMENT_OFFER_EXPIRED'
        );
    }
    if (state) return;
    await tx
        .insert(agreementResponseStates)
        .values({
            agreementVersionId: terms.version.id,
            waitingForTitles: await readActivationBlocked({ tx, terms })
        })
        .onConflictDoNothing();
}

/**
 * Whether anything keeps this offer from being activated today. CARD asks the authorization
 * verdict itself (previous agreement, signup freeze, live titles); MANUAL has no authorization
 * step, so it reads the same title blockers and any previous ACTIVE agreement (D34).
 */
async function readActivationBlocked(input: {
    readonly tx: DrizzleClient;
    readonly terms: NonNullable<Awaited<ReturnType<typeof agreementModel.findVersionWithLines>>>;
}): Promise<boolean> {
    const { tx, terms } = input;
    if (terms.version.paymentMethod === 'CARD') {
        const verdict = await checkAgreementAuthorizable({
            tx,
            agreementId: terms.agreement.id,
            versionId: terms.version.id
        });
        return !verdict.allowed;
    }
    const validation = await validateAgreementTerms({
        tx,
        customerUserId: terms.agreement.customerUserId,
        at: 'AUTHORIZE',
        versionId: terms.version.id,
        terms: AgreementVersionTermsSchema.parse({
            paymentMethod: terms.version.paymentMethod,
            amountMinor: terms.version.amountMinor,
            cycle: terms.version.cycle,
            graceDays: terms.version.graceDays,
            lines: terms.lines.map(({ vertical, planVersionId }) => ({ vertical, planVersionId })),
            items: terms.items.map(({ text }) => text)
        })
    });
    if (validation.blocking.length > 0) return true;
    const open = await readCustomerOpenAgreements({
        tx,
        customerUserId: terms.agreement.customerUserId
    });
    return open.some((row) => row.agreementId !== terms.agreement.id && row.status === 'ACTIVE');
}

/** Queue one staff notice with the response write; no customer text reaches logs or audit. */
export async function enqueueAgreementCustomerResponse(
    input: {
        readonly tx: DrizzleClient;
        readonly agreementId: string;
        readonly versionId: string;
        readonly createdBy: string;
        readonly tradeName: string;
        readonly occurrenceId: string;
        readonly kind: 'adjustment-requested' | 'interest-recorded' | 'customer-withdrew';
        readonly message?: string;
    },
    ports: AgreementResponsePorts
): Promise<void> {
    const recipients = await ports.recipients({ tx: input.tx, createdBy: input.createdBy });
    const template = `billing.agreement-${input.kind}`;
    if (recipients.length === 0) {
        // A failed, addressless row is operational evidence, never a sendable fallback recipient.
        await input.tx
            .insert(emailOutbox)
            .values({
                recipientEmail: '',
                template,
                status: 'failed',
                lastError: 'NO_ELIGIBLE_AGREEMENT_RECIPIENT',
                payload: { agreementId: input.agreementId, versionId: input.versionId },
                dedupKey: buildEmailDedupKey({
                    recipient: input.agreementId,
                    template,
                    occurrence: buildEventOccurrence({ eventId: input.occurrenceId })
                })
            })
            .onConflictDoNothing();
        return;
    }
    for (const recipient of recipients) {
        await emailOutboxModel.enqueue(
            {
                recipientUserId: recipient.userId,
                recipientEmail: recipient.email,
                template,
                payload: {
                    agreementId: input.agreementId,
                    versionId: input.versionId,
                    tradeName: input.tradeName,
                    locale: recipient.locale,
                    ...(input.message === undefined ? {} : { message: input.message })
                },
                dedupKey: buildEmailDedupKey({
                    recipient: recipient.userId,
                    template,
                    occurrence: buildEventOccurrence({ eventId: input.occurrenceId })
                })
            },
            input.tx
        );
    }
}
