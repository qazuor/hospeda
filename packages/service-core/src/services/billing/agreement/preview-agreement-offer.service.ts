import { accountAccessGrantModel, agreementModel, type DrizzleClient, getDb } from '@repo/db';
import type {
    AdminAgreementPreviewResponse,
    AgreementCustomer,
    AgreementProblemCode,
    AgreementVersionTerms,
    VerticalEnum
} from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { isAccountUsable } from '../../accountAccess/account-access.policy';
import { readCustomerOpenAgreements } from './read-customer-open-agreements';
import { type AgreementValidationResult, validateAgreementTerms } from './validate-agreement-terms';

/** One problem the preview lists, keyed by the closed agreement reason vocabulary. */
interface PreviewProblem {
    readonly code: AgreementProblemCode;
    readonly vertical: VerticalEnum | null;
    readonly params?: Readonly<Record<string, string | number>>;
}

/** Maps the customer's open agreements into their refusal problems (AC-1.4, D14). */
function openAgreementProblems(input: {
    readonly terms: AgreementVersionTerms;
    readonly customerUserId: string | null;
    readonly tx: DrizzleClient;
    readonly replacingAgreementId: string | null;
}): Promise<readonly PreviewProblem[]> {
    const { terms, customerUserId, tx, replacingAgreementId } = input;
    if (customerUserId === null) return Promise.resolve([]);
    return readCustomerOpenAgreements({ tx, customerUserId }).then((agreements) =>
        agreements.flatMap((agreement): PreviewProblem[] => {
            // A replacement never reports the agreement it is replacing (AC-8.15);
            // every other open agreement of the customer still does.
            if (agreement.agreementId === replacingAgreementId) return [];
            if (agreement.status === 'OFFERED') {
                return [
                    {
                        code: 'AGREEMENT_ALREADY_OFFERED',
                        vertical: null,
                        params: { existingAgreementId: agreement.agreementId }
                    }
                ];
            }
            if (agreement.status === 'ACTIVE') {
                if (agreement.payerStatus === 'CANCEL_SCHEDULED') {
                    return terms.paymentMethod === 'MANUAL'
                        ? [
                              {
                                  code: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                                  vertical: null,
                                  params: { previousAgreementId: agreement.agreementId }
                              }
                          ]
                        : [];
                }
                return [
                    {
                        code: 'AGREEMENT_ALREADY_LIVE',
                        vertical: null,
                        params: { existingAgreementId: agreement.agreementId }
                    }
                ];
            }
            return [];
        })
    );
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
        if (!isAccountUsable({ account, now })) {
            customerProblems.push({ code: 'AGREEMENT_CUSTOMER_UNAVAILABLE', vertical: null });
        }
        customerUserId = input.customer.userId;
    } else {
        const account = await accountAccessGrantModel.findAccountByEmail(
            { email: input.customer.email },
            db
        );
        if (account) {
            customerProblems.push({
                code: 'AGREEMENT_CUSTOMER_EXISTS',
                vertical: null,
                params: { userId: account.id }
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

    const blockingProblems: PreviewProblem[] = validated.blocking.map((row) => ({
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

    const problems: PreviewProblem[] = [
        ...validated.problems.map((problem) => ({
            ...problem,
            vertical: problem.vertical as VerticalEnum
        })),
        ...blockingProblems,
        ...openProblems,
        ...customerProblems
    ];

    return {
        valid: problems.length === 0,
        problems: problems.map((problem) => ({
            code: problem.code,
            vertical: problem.vertical,
            ...(problem.params === undefined ? {} : { params: problem.params })
        })),
        blocking: validated.blocking.map((row) => ({
            kind: row.kind,
            id: row.id,
            vertical: row.vertical as VerticalEnum,
            status: row.status,
            paymentMethod: row.paymentMethod
        }))
    };
}
