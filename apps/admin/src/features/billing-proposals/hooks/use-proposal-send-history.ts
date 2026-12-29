import type { CommercialProposalDetail } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { readProposalDetail } from './use-proposal-queries';

/** A fresh read on every opening; cached history cannot authorize another email. */
export function useProposalSendHistory({
    id,
    open
}: {
    readonly id: string;
    readonly open: boolean;
}) {
    const [history, setHistory] = useState<{
        status: 'loading' | 'ready' | 'error';
        detail?: CommercialProposalDetail;
        error?: unknown;
    }>({ status: 'loading' });
    useEffect(() => {
        if (!open) {
            setHistory({ status: 'loading' });
            return;
        }
        let active = true;
        setHistory({ status: 'loading' });
        void readProposalDetail({ id }).then(
            (detail) => {
                if (active) setHistory({ status: 'ready', detail });
            },
            (error: unknown) => {
                if (active) setHistory({ status: 'error', error });
            }
        );
        return () => {
            active = false;
        };
    }, [id, open]);
    const refresh = async () => {
        try {
            const detail = await readProposalDetail({ id });
            const next = { status: 'ready' as const, detail };
            setHistory(next);
            return next;
        } catch (error) {
            const next = { status: 'error' as const, error };
            setHistory(next);
            return next;
        }
    };
    return { ...history, refresh };
}
