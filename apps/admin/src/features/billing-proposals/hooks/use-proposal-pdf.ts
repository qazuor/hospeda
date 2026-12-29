/** Download of the PDF of one version of a proposal (HOS-3300). */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { adminFetch } from '@/lib/api/admin-fetch';
import { getApiBaseUrl } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { isProposalGone } from '../lib/proposal-errors';
import { proposalKeys } from './use-proposal-queries';

/** The version whose PDF is asked for. */
export interface ProposalPdfInput {
    readonly id: string;
    /** Number of the proposal, for the fallback file name. */
    readonly number: number;
    readonly versionNumber: number;
}

/** The PDF of a version and the name to save it with. */
export interface ProposalPdf {
    readonly blob: Blob;
    readonly fileName: string;
}

/** The name the server gave the file, or `undefined` when the browser cannot read it. */
function readFileName({ response }: { readonly response: Response }): string | undefined {
    return /filename="([^"/\\]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
}

/** The body of a refusal, or `undefined` when it is not JSON. */
async function readErrorBody({ response }: { readonly response: Response }): Promise<unknown> {
    try {
        return await response.json();
    } catch {
        return undefined;
    }
}

/**
 * Fetches the stored PDF of an issued version, or the watermarked preview of a draft. The
 * screen decides what to do with the bytes and shows the error itself. When the proposal was
 * erased or deleted meanwhile, what is loaded of it is dropped before reading it again.
 */
export function useProposalPdf() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({
            id,
            number,
            versionNumber
        }: ProposalPdfInput): Promise<ProposalPdf> => {
            const url = `${getApiBaseUrl()}/api/v1/admin/commercial-proposals/${encodeURIComponent(id)}/versions/${versionNumber}/pdf`;
            const response = await adminFetch({ url });
            if (!response.ok) {
                throw new ApiError(`Request failed (${response.status})`, {
                    status: response.status,
                    body: await readErrorBody({ response }),
                    url,
                    method: 'GET'
                });
            }
            return {
                blob: await response.blob(),
                fileName:
                    readFileName({ response }) ??
                    `hospeda-${String(number).padStart(4, '0')}-v${versionNumber}.pdf`
            };
        },
        retry: false,
        onError: (error, { id }) => {
            if (!isProposalGone({ error })) return;
            // Not an invalidation: the old data would stay in sight if reading it again failed.
            void queryClient.resetQueries({ queryKey: proposalKeys.detail({ id }) });
            void queryClient.resetQueries({ queryKey: proposalKeys.lists() });
        },
        meta: { errorNotice: 'silent' }
    });
}
