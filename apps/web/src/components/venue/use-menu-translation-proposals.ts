import { useEffect, useRef, useState } from 'react';
import {
    type MenuTranslationProposal,
    type MenuTranslationSource,
    requestMenuTranslation,
    VENUE_MENU_TRANSLATION_BATCH_SIZE,
    VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION
} from '@/lib/api/venue-menu-translation';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import type { MenuItemDraft, MenuSectionDraft } from './venue-menu-draft';
import { menuTranslationSource } from './venue-menu-draft';

type Row = MenuItemDraft | MenuSectionDraft;
type Candidate = { readonly row: Row; readonly kind: MenuTranslationSource['kind'] };

/** Flatten the requested courses, keeping each suggestion tied to its exact draft row. */
export function menuTranslationCandidates({
    sections
}: {
    readonly sections: readonly MenuSectionDraft[];
}): Candidate[] {
    return sections.flatMap((section) => [
        { row: section, kind: 'section' as const },
        ...section.items.map((row) => ({ row, kind: 'dish' as const }))
    ]);
}

/** Keep proposals out of both the draft and the existing save payload until acceptance. */
export function useMenuTranslationProposals({
    listingId,
    sections,
    locale,
    t
}: {
    readonly listingId: string;
    readonly sections: readonly MenuSectionDraft[];
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}) {
    const [proposals, setProposals] = useState<ReadonlyMap<Row, MenuTranslationProposal>>(
        new Map()
    );
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [overflow, setOverflow] = useState<ReadonlySet<Row>>(new Set());
    const run = useRef(0);
    useEffect(
        () => () => {
            run.current += 1;
        },
        []
    );

    // Immutable draft rows retain their identity on moves, not on edits/removal.
    useEffect(() => {
        if (proposals.size === 0) return;
        const live = new Set(menuTranslationCandidates({ sections }).map(menuTranslationSource));
        setProposals((current) => {
            const retained = new Map([...current].filter(([row]) => live.has(row)));
            return retained.size === current.size ? current : retained;
        });
    }, [sections, proposals]);

    async function request({ candidates }: { readonly candidates: readonly Candidate[] }) {
        if (busy) return;
        const named = candidates.filter(({ row }) => row.name.trim());
        if (named.length === 0) return;
        const selected = named.slice(0, VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION);
        const operationId = crypto.randomUUID();
        const currentRun = ++run.current;
        setBusy(true);
        setMessage('');
        try {
            for (
                let offset = 0;
                offset < selected.length;
                offset += VENUE_MENU_TRANSLATION_BATCH_SIZE
            ) {
                const batch = selected.slice(offset, offset + VENUE_MENU_TRANSLATION_BATCH_SIZE);
                const result = await requestMenuTranslation({
                    listingId,
                    operationId,
                    rows: batch.map(({ kind, row }) => ({
                        kind,
                        name: row.name,
                        description: row.description
                    }))
                });
                if (run.current !== currentRun) return;
                if (!result.ok) {
                    const fallback = t('venueMenuAi.error');
                    const { code, ...error } = result.error;
                    setMessage(
                        translateApiError({
                            error: code === 'PROVIDER_ERROR' ? error : result.error,
                            locale,
                            fallback
                        })
                    );
                    return;
                }
                const rows = result.data.rows;
                if (rows.length !== batch.length) {
                    setMessage(t('venueMenuAi.error'));
                    return;
                }
                if (
                    rows.some(
                        (row, index) =>
                            !row.nameI18n ||
                            (batch[index]?.row.description.trim() && !row.descriptionI18n)
                    )
                ) {
                    setMessage(t('venueMenuAi.partial'));
                }
                setProposals((current) => {
                    const next = new Map(current);
                    batch.forEach(({ row }, index) => {
                        const proposal = rows[index];
                        if (proposal && (proposal.nameI18n || proposal.descriptionI18n))
                            next.set(menuTranslationSource({ row }), proposal);
                    });
                    return next;
                });
            }
            setOverflow(new Set(named.slice(selected.length).map(menuTranslationSource)));
        } finally {
            if (run.current === currentRun) setBusy(false);
        }
    }

    function discard({ row }: { readonly row: Row }) {
        setProposals((current) => {
            const next = new Map(current);
            next.delete(menuTranslationSource({ row }));
            return next;
        });
    }

    function proposalFor({ row }: { readonly row: Row }) {
        return proposals.get(menuTranslationSource({ row }));
    }

    const remaining = menuTranslationCandidates({ sections }).filter(({ row }) =>
        overflow.has(menuTranslationSource({ row }))
    );
    return { busy, message, proposalFor, request, discard, remaining };
}
