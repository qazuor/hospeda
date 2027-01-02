/**
 * Sending, cancelling and applying a conversion (HOS-55, U13.15).
 *
 * None of the three routes takes the version that was read, so before sending or applying the
 * conversion and its preview are read again: if they are not what the person is looking at, nothing
 * is sent. After a request, whatever it answered, the conversion is read again.
 */
import type { ConversionAdminDetail, ConversionPreviewResponse } from '@repo/schemas';
import {
    type QueryClient,
    useIsMutating,
    useMutation,
    useQueryClient
} from '@tanstack/react-query';
import { useRef } from 'react';
import { requireConnection } from '@/features/accommodations/hooks/useAccommodationUnits';
import { readApiRefusal } from '@/lib/errors';
import {
    type ActionResult,
    type ConversionAction,
    readShown,
    type ShownConversion
} from '../utils/conversion-actions';
import {
    conversionsQueryKeys,
    fetchConversion,
    fetchConversionPreview,
    isOpenConversion,
    postConversionAction
} from './useConversions';

/** Reads a conversion again and leaves it on the screen. */
async function readDetail({
    client,
    id
}: {
    readonly client: QueryClient;
    readonly id: string;
}): Promise<ConversionAdminDetail> {
    // A reading that is on its way may be older than this one.
    await client.cancelQueries({ queryKey: conversionsQueryKeys.one(id) });
    const detail = await fetchConversion({ id });
    client.setQueryData(conversionsQueryKeys.detail(id), detail);
    void client.invalidateQueries({ queryKey: conversionsQueryKeys.preview(id) });
    return detail;
}

/** Reads what is about to be sent or applied, and leaves it on the screen. */
async function readNow({
    client,
    id
}: {
    readonly client: QueryClient;
    readonly id: string;
}): Promise<{ readonly detail: ConversionAdminDetail; readonly shown: ShownConversion }> {
    const detail = await readDetail({ client, id });
    let preview: ConversionPreviewResponse | null = null;
    let planHash: string | null = null;
    if (isOpenConversion(detail.status) && detail.plan !== null) {
        try {
            await client.cancelQueries({ queryKey: conversionsQueryKeys.preview(id) });
            const read = await fetchConversionPreview({ id });
            client.setQueryData(conversionsQueryKeys.preview(id), read);
            ({ preview, planHash } = read);
        } catch (error) {
            // The saved plan does not fit any more: that is a change, not a failed reading.
            if (readApiRefusal(error)?.status !== 409) throw error;
        }
    }
    return {
        detail,
        shown: readShown({ detail, preview: preview ? { preview, planHash } : null })
    };
}

/** What asks for an action. */
export interface ConversionActionInput {
    readonly action: ConversionAction;
    /** What the person was looking at. Cancelling closes it whatever it says. */
    readonly shown: ShownConversion;
}

/**
 * The three actions of a conversion. `run` answers `null` when another one is on its way, so two
 * clicks send one request. `recheck` reads the conversion after an answer that could not be read.
 */
export function useConversionActions({ id }: { readonly id: string }) {
    const client = useQueryClient();
    const mutationKey = ['accommodation-conversion-action', id] as const;
    /** A second click may come before anything is painted. */
    const isRunning = useRef(false);

    const mutation = useMutation({
        mutationKey,
        meta: { errorNotice: 'silent' },
        networkMode: 'always',
        retry: false,
        onMutate: requireConnection,
        mutationFn: async ({ action, shown }: ConversionActionInput): Promise<ActionResult> => {
            if (action !== 'cancel') {
                let now: Awaited<ReturnType<typeof readNow>>;
                try {
                    now = await readNow({ client, id });
                } catch (error) {
                    return { kind: 'unread', action, error, detail: null };
                }
                if (JSON.stringify(now.shown) !== JSON.stringify(shown)) {
                    return { kind: 'changed', action, error: null, detail: now.detail };
                }
            }
            let failure: { readonly error: unknown } | null = null;
            try {
                await postConversionAction({ id, action });
            } catch (error) {
                failure = { error };
            }
            const detail = await readDetail({ client, id }).catch(() => null);
            return failure
                ? { kind: 'failed', action, error: failure.error, detail }
                : { kind: 'done', action, error: null, detail };
        },
        onSettled: () => {
            void client.invalidateQueries({ queryKey: conversionsQueryKeys.one(id) });
            void client.invalidateQueries({ queryKey: conversionsQueryKeys.lists });
        }
    });

    /** Of this screen or of one that was left while its request was on the way. */
    const isPending = useIsMutating({ mutationKey }) > 0;

    async function run(input: ConversionActionInput): Promise<ActionResult | null> {
        if (isRunning.current || client.isMutating({ mutationKey }) > 0) return null;
        isRunning.current = true;
        try {
            return await mutation.mutateAsync(input);
        } catch (error) {
            // Only what stops it before starting gets here: nothing was sent.
            return { kind: 'unread', action: input.action, error, detail: null };
        } finally {
            isRunning.current = false;
        }
    }

    /** Reads the conversion again. `null` when it still cannot be read. */
    const recheck = (): Promise<ConversionAdminDetail | null> =>
        readDetail({ client, id }).catch(() => null);

    return { run, recheck, isPending };
}
