import type { AgreementLinkAuthorizeResponse } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import type { ApiResult } from '@/lib/api/types';
import {
    type AgreementAuthorizeError,
    resolveAgreementAuthorizeError
} from '@/lib/billing/agreement-authorize-error';

/** Authorization state shared by the account card and the signed-link island. */
export interface AgreementAuthorizeState {
    readonly status: 'idle' | 'submitting' | 'redirecting' | AgreementAuthorizeError['kind'];
    readonly error: AgreementAuthorizeError | null;
    readonly disabled: boolean;
    readonly showEmail: boolean;
    readonly clearEmail: boolean;
}

/** Execute a supplied API call without retaining its token or allowing concurrent presses. */
export function useAgreementAuthorize({
    authorize,
    surface,
    redirect = (url) => window.location.assign(url)
}: {
    readonly authorize: () => Promise<ApiResult<AgreementLinkAuthorizeResponse>>;
    readonly surface: 'account' | 'link';
    readonly redirect?: (url: string) => void;
}) {
    const [state, setState] = useState<AgreementAuthorizeState>({
        status: 'idle',
        error: null,
        disabled: false,
        showEmail: false,
        clearEmail: false
    });
    const emailInputRef = useRef<HTMLInputElement>(null);
    const busy = useRef(false);
    const generation = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            generation.current += 1;
            busy.current = false;
            if (timer.current !== null) clearTimeout(timer.current);
        },
        []
    );
    useEffect(() => {
        if (state.status === 'email_required' || state.status === 'email_rejected')
            emailInputRef.current?.focus();
    }, [state]);
    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            if (!event.persisted || state.status !== 'redirecting') return;
            busy.current = false;
            setState((previous) => ({ ...previous, status: 'idle', disabled: false }));
        };
        window.addEventListener('pageshow', onPageShow);
        return () => window.removeEventListener('pageshow', onPageShow);
    }, [state.status]);

    const submit = async () => {
        if (busy.current) return;
        busy.current = true;
        const current = generation.current;
        // Capture the same call for the single automatic retry, even across a rerender.
        const call = authorize;
        const run = async (retried: boolean): Promise<void> => {
            setState((previous) => ({
                ...previous,
                status: 'submitting',
                disabled: true,
                error: null,
                clearEmail: false
            }));
            let result: ApiResult<AgreementLinkAuthorizeResponse>;
            try {
                result = await call();
            } catch {
                result = { ok: false, error: { status: 0, message: '' } };
            }
            if (current !== generation.current) return;
            if (result.ok) {
                setState((previous) => ({ ...previous, status: 'redirecting', disabled: true }));
                redirect(result.data.checkoutUrl);
                return;
            }
            const error = resolveAgreementAuthorizeError({ error: result.error, surface });
            if (error.autoRetry && !retried) {
                timer.current = setTimeout(() => {
                    void run(true);
                }, 2000);
                return;
            }
            const disabled = error.retryAfterMs > 0;
            busy.current = disabled;
            setState((previous) => ({
                status: error.kind,
                error,
                disabled,
                showEmail:
                    previous.showEmail ||
                    error.kind === 'email_required' ||
                    error.kind === 'email_rejected',
                clearEmail: error.kind === 'email_required'
            }));
            if (disabled)
                timer.current = setTimeout(() => {
                    busy.current = false;
                    setState((previous) => ({ ...previous, disabled: false }));
                }, error.retryAfterMs);
        };
        await run(false);
    };
    return {
        ...state,
        submit,
        emailInputRef,
        processingTitleKey: 'billing.agreements.processing.title',
        retryLabelKey: 'billing.agreements.processing.retry'
    };
}
