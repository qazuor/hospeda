import { eq, getDb, subscriptions } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import type { A5Ports } from '../addon/addon-instance-a5';
import type { AgreementCustomerActivationPorts } from '../agreement/activate-agreement-payer.ts';
import { activateAgreementPayer } from '../agreement/activate-agreement-payer.ts';
import { assertNotAgreementChild } from '../agreement/agreement-errors.ts';
import { activateAuthorizedComplement } from '../notice/complement-authorized';
import { activatePendingWithSignupNotice } from './activate-pending-with-signup-notice';
import {
    type AfterSubscriptionActivatedPorts,
    afterSubscriptionActivated
} from './after-activation-commit';
import type { SuccessionCloser } from './subscription-billing-ports';

/** Ports of {@link activatePending}; `complements` is required only by an add-on row. */
export interface ActivatePendingPorts
    extends AfterSubscriptionActivatedPorts,
        AgreementCustomerActivationPorts {
    readonly successionCloser?: SuccessionCloser;
    readonly complements?: A5Ports;
}

/**
 * Outcome of the funnel. `terminal` says a row that was not activated has nothing left to retry,
 * so a caller that loops over optimistic updates must stop and acknowledge.
 */
export interface ActivatePendingResult {
    readonly activated: boolean;
    readonly terminal: boolean;
    readonly touristVipCancelled: number;
}

const NOT_WRITTEN = { activated: false, terminal: false, touristVipCancelled: 0 } as const;

/**
 * The one door through which the provider's sites (notice, by-id read, S3 and the credited-pending
 * sweep) activate a pending row they just read as authorized (HOS-3559, AC-5.1). It reads the
 * class without a lock and dispatches: an agreement payer to {@link activateAgreementPayer}, a
 * principal and an add-on to their own acts. Each act runs its after-commit work here.
 * A child of an agreement is never activated directly: it follows its payer.
 *
 * @param input.subscriptionId - The row whose authorization the provider reads as active
 * @param input.now - The act's instant
 * @param input.nextChargeAt - The provider's next payment date from the authorizing read (HOS-2223)
 * @param ports - Ports of the activation and of its after-commit work
 * @returns Whether this call activated the row, and whether there is anything left to retry
 */
export async function activatePending(
    input: {
        readonly subscriptionId: string;
        readonly now: Date;
        readonly nextChargeAt?: Date | null;
    },
    ports: ActivatePendingPorts
): Promise<ActivatePendingResult> {
    const { subscriptionId, now, nextChargeAt } = input;
    const [row] = await getDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1);
    if (!row) return NOT_WRITTEN;
    assertNotAgreementChild(row);
    switch (row.class) {
        case 'ACUERDO': {
            const result = await activateAgreementPayer(
                { subscriptionId, now, nextChargeAt },
                ports
            );
            if (!result.activated) {
                await result.afterCommit?.();
                return { ...NOT_WRITTEN, terminal: result.terminal };
            }
            const { touristVipCancelled } = await result.afterCommit();
            return { activated: true, terminal: false, touristVipCancelled };
        }
        case 'PRINCIPAL': {
            const wrote = await activatePendingWithSignupNotice(
                { subscriptionId, now, nextChargeAt },
                { successionCloser: ports.successionCloser }
            );
            if (!wrote) return NOT_WRITTEN;
            const { touristVipCancelled } = await afterSubscriptionActivated(
                { subscription: row },
                ports
            );
            return { activated: true, terminal: false, touristVipCancelled };
        }
        case 'COMPLEMENTO':
            return (await activateAuthorizedComplement(input, ports))
                ? { activated: true, terminal: false, touristVipCancelled: 0 }
                : NOT_WRITTEN;
        default:
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Unsupported pending subscription class'
            );
    }
}
