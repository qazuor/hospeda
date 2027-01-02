import {
    type AdminAgreementDetailResponse,
    AdminAgreementPreviewResponseSchema,
    type AgreementVersionTerms
} from '@repo/schemas';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchApi } from '@/lib/api/client';
import {
    type AgreementOfferGone,
    agreementOfferGone,
    isUncertainOutcome
} from '../lib/agreement-offer-state';
import { useAgreementMutations } from './useAgreementMutations';

const SHOWN_INLINE = { errorNotice: 'silent' } as const;

/** What the wizard says after an answer it cannot take at face value. */
export type AgreementReplaceNotice = 'unreadable' | 'unverified' | 'unchanged' | null;

/** The replacement of one pending offer, as the wizard drives it. */
export interface AgreementOfferReplacement {
    readonly agreementId: string;
    readonly preview: (
        terms: AgreementVersionTerms
    ) => Promise<typeof AdminAgreementPreviewResponseSchema._output>;
    /** `stopped` means nothing is left to say here: `gone` or `notice` says why. */
    readonly submit: (terms: AgreementVersionTerms) => Promise<'published' | 'stopped'>;
    readonly recheck: () => Promise<void>;
    readonly previewPending: boolean;
    readonly busy: boolean;
    readonly gone: AgreementOfferGone | null;
    readonly notice: AgreementReplaceNotice;
}

/**
 * Publishes new terms over the offer `versionId` of one agreement. The agreement is read again
 * before sending and after a refusal or a lost answer, so that an offer that expired, was paid
 * or was withdrawn meanwhile is said, and a repeat is only offered over a confirmed state.
 */
export function useAgreementOfferReplacement({
    agreementId,
    versionId,
    reread
}: {
    readonly agreementId: string;
    readonly versionId: string | undefined;
    /** Reads the agreement now; null when it could not be read. */
    readonly reread: () => Promise<AdminAgreementDetailResponse | null>;
}): AgreementOfferReplacement {
    const { publish } = useAgreementMutations({ agreementId });
    const preview = useMutation({
        mutationFn: async (body: AgreementVersionTerms) =>
            (
                await fetchApi({
                    path: `/api/v1/admin/billing/agreements/${agreementId}/versions/preview`,
                    method: 'POST',
                    body,
                    schema: AdminAgreementPreviewResponseSchema
                })
            ).data,
        meta: SHOWN_INLINE
    });
    const [gone, setGone] = useState<AgreementOfferGone | null>(null);
    const [notice, setNotice] = useState<AgreementReplaceNotice>(null);
    const [busy, setBusy] = useState(false);

    const check = async (): Promise<'current' | 'gone' | 'unreadable'> => {
        const detail = await reread();
        if (!detail) return 'unreadable';
        const reason = agreementOfferGone({ detail, versionId });
        if (reason) setGone(reason);
        return reason ? 'gone' : 'current';
    };
    const settleUnknown = async () => {
        const state = await check();
        setNotice(state === 'current' ? 'unchanged' : state === 'gone' ? null : 'unverified');
    };
    const submit = async (terms: AgreementVersionTerms): Promise<'published' | 'stopped'> => {
        setBusy(true);
        setNotice(null);
        try {
            const before = await check();
            if (before === 'unreadable') setNotice('unreadable');
            if (before !== 'current') return 'stopped';
            try {
                const result = await publish.mutateAsync(terms);
                if (result.changeKind === 'INITIAL') return 'published';
                setGone('loweredInstead');
                return 'stopped';
            } catch (error) {
                if (isUncertainOutcome({ error })) {
                    await settleUnknown();
                    return 'stopped';
                }
                if ((await check()) === 'gone') return 'stopped';
                throw error;
            }
        } finally {
            setBusy(false);
        }
    };
    const recheck = async () => {
        setBusy(true);
        try {
            await settleUnknown();
        } finally {
            setBusy(false);
        }
    };
    return {
        agreementId,
        preview: preview.mutateAsync,
        submit,
        recheck,
        previewPending: preview.isPending,
        busy,
        gone,
        notice
    };
}
