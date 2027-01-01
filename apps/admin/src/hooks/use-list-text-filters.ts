import { useCallback } from 'react';
import { z } from 'zod';
import { decodeSearchText, useUrlSearchDraft } from './use-url-search-draft';

interface ListSearch {
    readonly page: number;
    readonly q?: string | undefined;
}

/** The `q` of a list address: what does not read as a search text is no search. */
export const listTextSchema = z.preprocess(
    decodeSearchText,
    z.string().trim().max(200).optional().catch(undefined)
);
const readText = (value: unknown) => listTextSchema.parse(value) ?? '';
const normalize = (text: string) => text.trim().slice(0, 200).trimEnd();

/**
 * Text search plus filters of a paginated list whose state lives in the address.
 * A new text goes back to page one, and a filter never loses the text still waiting.
 *
 * @param input.q - The text the address holds now
 * @param input.navigate - The route's own navigate
 * @returns The text shown in the input, its editor, and the filter writer
 */
export function useListTextFilters<Search extends ListSearch>({
    q,
    navigate
}: {
    readonly q: string | undefined;
    readonly navigate: (input: {
        search: (previous: Search) => Search;
        replace: boolean;
    }) => unknown;
}) {
    const onCommit = useCallback(
        (text: string) =>
            void navigate({
                search: (previous) => ({ ...previous, q: text || undefined, page: 1 }),
                replace: true
            }),
        [navigate]
    );
    const { draft, editDraft, takeDraft } = useUrlSearchDraft({
        searchKey: 'q',
        initialValue: q ?? '',
        normalize,
        readText,
        onCommit
    });
    return {
        draft,
        editDraft,
        changeFilters(next: Partial<Search>, override?: string) {
            const text = takeDraft(override) || undefined;
            void navigate({
                search: (previous) => ({
                    ...previous,
                    ...next,
                    q: text,
                    page: text === previous.q ? (next.page ?? previous.page) : 1
                }),
                replace: false
            });
        }
    };
}
