import { accountAccessGrantModel, agreementModel, type DrizzleClient, getDb } from '@repo/db';
import type {
    AdminAgreementPreviewResponse,
    AgreementCustomer,
    AgreementProblemCode,
    AgreementVersionTerms,
    VerticalEnum
} from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError } from '../../../types';
import { isAccountUsable } from '../../accountAccess/account-access.policy';
import { agreementVersionNotOffered } from './agreement-errors';
import { assertNotOwnAgreement } from './assert-agreement-staff-access';
import { readAgreementForVersionAct } from './assert-agreement-version-actor';
import { findAgreementCustomer } from './find-agreement-customer';
import { openAgreementRefusals } from './open-agreement-refusals';
import { readCustomerOpenAgreements } from './read-customer-open-agreements';
import { readOfferedVersion } from './read-offered-version';
import { type AgreementValidationResult, validateAgreementTerms } from './validate-agreement-terms';

/** One problem the preview lists, keyed by the closed agreement reason vocabulary. */
interface PreviewProblem {
    readonly code: AgreementProblemCode;
    readonly vertical: VerticalEnum | null;
    readonly params?: Readonly<Record<string, string | number>>;
}

/** The refusals of the customer's open agreements, as the offer orders them (AC-1.4, D34). */
async function openAgreementProblems(input: {
    readonly terms: AgreementVersionTerms;
    readonly customerUserId: string | null;
    readonly tx: DrizzleClient;
    readonly replacingAgreementId: string | null;
}): Promise<readonly PreviewProblem[]> {
    const { terms, customerUserId, tx, replacingAgreementId } = input;
    if (customerUserId === null) return [];
    const agreements = await readCustomerOpenAgreements({ tx, customerUserId });
    return openAgreementRefusals({
        // A replacement never reports the agreement it is replacing (AC-8.15);
        // every other open agreement of the customer still does.
        open: agreements.filter(({ agreementId }) => agreementId !== replacingAgreementId),
        paymentMethod: terms.paymentMethod
    }).map(({ code, params }) => ({ code, vertical: null, params }));
}

/**
 * The offer preview (AC-1.1, AC-1.3, AC-1.5, AC-1.8, AC-1.9): runs the shared
 * validator plus the agreement-state and customer checks, and lists every
 * refusal without throwing. It writes nothing. A NEW customer has no blockers
 * and no open agreements to search; an email that already has an account lists
 * `AGREEMENT_CUSTOMER_EXISTS`. An EXISTING customer whose account is missing
 * answers 404, and one that is banned or a system account lists
 * `AGREEMENT_CUSTOMER_UNAVAILABLE`. A replacement preview (`POST
 * /:id/versions/preview`) passes `replacingVersionId`: the offered version's own
 * children are not blockers, and the replaced agreement's own
 * `AGREEMENT_ALREADY_OFFERED` / `AGREEMENT_ALREADY_LIVE` never appears (AC-8.15);
 * any other open agreement still lists its refusal.
 */
export async function previewAgreementOffer(input: {
    readonly actor?: Actor;
    readonly tx?: DrizzleClient;
    readonly terms: AgreementVersionTerms;
    readonly customer: AgreementCustomer;
    readonly now?: Date;
    readonly replacingVersionId?: string;
}): Promise<AdminAgreementPreviewResponse> {
    const db = input.tx ?? getDb();
    const now = input.now ?? new Date();

    let customerUserId: string | null = null;
    const customerProblems: PreviewProblem[] = [];

    if (input.customer.kind === 'EXISTING') {
        const account = await accountAccessGrantModel.findAccountById(
            { id: input.customer.userId },
            db
        );
        if (!account) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Customer not found');
        }
        if (input.actor) assertNotOwnAgreement({ actor: input.actor, customerUserId: account.id });
        if (!isAccountUsable({ account, now })) {
            customerProblems.push({ code: 'AGREEMENT_CUSTOMER_UNAVAILABLE', vertical: null });
        }
        customerUserId = input.customer.userId;
    } else {
        // Any letter case, as the offer's account creation looks for it (AC-18.3).
        const userId = (await findAgreementCustomer({ tx: db, email: input.customer.email }))?.id;
        if (userId !== undefined) {
            if (input.actor) assertNotOwnAgreement({ actor: input.actor, customerUserId: userId });
            customerProblems.push({
                code: 'AGREEMENT_CUSTOMER_EXISTS',
                vertical: null,
                params: { userId }
            });
        }
    }

    const validated: AgreementValidationResult = await validateAgreementTerms({
        tx: db,
        customerUserId,
        terms: input.terms,
        at: 'OFFER',
        replacingVersionId: input.replacingVersionId
    });

    // Subscriptions before grants, as the offer names its single reason.
    const blockingProblems: PreviewProblem[] = [...validated.blocking]
        .sort((a, b) => Number(a.kind !== 'SUBSCRIPTION') - Number(b.kind !== 'SUBSCRIPTION'))
        .map((row) => ({
            code:
                row.kind === 'SUBSCRIPTION'
                    ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
                    : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
            vertical: row.vertical as VerticalEnum
        }));

    const replacingAgreementId =
        input.replacingVersionId === undefined
            ? null
            : await agreementModel.findAgreementIdForVersion({
                  versionId: input.replacingVersionId,
                  tx: db
              });

    const openProblems = await openAgreementProblems({
        terms: input.terms,
        customerUserId,
        tx: db,
        replacingAgreementId
    });

    // In the order the offer refuses: customer, other agreements, terms, blockers.
    const problems: PreviewProblem[] = [
        ...customerProblems,
        ...openProblems,
        ...validated.problems.map((problem) => ({
            ...problem,
            vertical: problem.vertical as VerticalEnum
        })),
        ...blockingProblems
    ];

    return {
        valid: problems.length === 0,
        problems: problems.map((problem) => ({
            code: problem.code,
            vertical: problem.vertical,
            ...(problem.params === undefined ? {} : { params: problem.params })
        })),
        warnings: [...validated.warnings],
        blocking: validated.blocking.map((row) => ({
            kind: row.kind,
            id: row.id,
            vertical: row.vertical as VerticalEnum,
            status: row.status,
            paymentMethod: row.paymentMethod
        }))
    };
}

/**
 * The preview of a new version of a pending offer (`POST /:id/versions/preview`, AC-8.15): the
 * same checks the replacement runs, listed instead of thrown. It writes nothing.
 *
 * @throws {ServiceError} 403, 404, or 409 `AGREEMENT_VERSION_NOT_OFFERED` when the agreement has
 *   no offered version
 */
export async function previewAgreementVersion(input: {
    readonly actor: Actor;
    readonly agreementId: string;
    readonly terms: AgreementVersionTerms;
    readonly now?: Date;
}): Promise<AdminAgreementPreviewResponse> {
    const { actor, agreementId, now } = input;
    const db = getDb();
    const { agreement, terms } = await readAgreementForVersionAct({ ...input, db });
    const { offered } = await readOfferedVersion({ tx: db, agreementId });
    if (!offered) throw agreementVersionNotOffered();
    return previewAgreementOffer({
        actor,
        terms,
        customer: { kind: 'EXISTING', userId: agreement.customerUserId },
        now,
        replacingVersionId: offered.id
    });
}
