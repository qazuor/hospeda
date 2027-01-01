import { useState } from 'react';

type PaymentExceptionTarget = { readonly subscriptionId: string } & (
    | { readonly action: 'unpaid'; readonly installmentId: string }
    | { readonly action: 'unallocated' }
);

/** Retains opened targets and uncertain writes; payment requests belong to the shared dialogs. */
export function useAgreementPaymentExceptions() {
    const [target, setTarget] = useState<PaymentExceptionTarget | null>(null);
    const [uncertain, setUncertain] = useState<ReadonlySet<string>>(() => new Set());
    const close = (unknown: boolean) => {
        if (unknown && target) {
            const key = target.action === 'unallocated' ? target.action : target.installmentId;
            setUncertain((previous) => new Set([...previous, key]));
        }
        setTarget(null);
    };
    return { target, setTarget, uncertain, close };
}
