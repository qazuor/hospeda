import { type ReactNode, useId, useState } from 'react';
import type { ColumnTFunction } from '@/components/entity-list/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getPublicationStatusBadgeOptions } from '@/features/listing/config/publication-status-options';
import { useDebounce } from '@/hooks/use-debounce';
import { useTranslations } from '@/hooks/use-translations';
import { type ListingOption, useListingSearch } from '../hooks/useConversionListings';
import { describeReadError } from '../utils/conversion-errors';
import { PageButtons } from './PageButtons';

const ROOT = 'admin-pages.accommodationConversions.start';
const CLOSED_STATUSES: readonly string[] = ['ARCHIVED', 'MODERATED', 'PURGED'];

/** A search of listings by name, page by page, where each one can be taken. */
export function ListingPicker({
    label,
    ownerId,
    isSingle = false,
    hiddenIds = [],
    isDisabled,
    renderAction
}: {
    readonly label: string;
    readonly ownerId?: string;
    readonly isSingle?: boolean;
    readonly hiddenIds?: readonly string[];
    readonly isDisabled: boolean;
    /** The button of a listing that can take part. */
    readonly renderAction: (listing: ListingOption) => ReactNode;
}) {
    const { t } = useTranslations();
    const inputId = useId();
    const [text, setText] = useState('');
    const [page, setPage] = useState(1);
    const search = useDebounce(text.trim(), 300);
    // Without an owner the list is every listing there is: first a name has to be typed.
    const isEnabled = ownerId !== undefined || search.length >= 2;
    const { data, error, isFetching, refetch } = useListingSearch({
        search,
        ownerId,
        isSingle,
        page,
        enabled: isEnabled
    });
    const readFailure = error ? describeReadError({ error, t }) : null;
    const shown = (isEnabled ? (data?.items ?? []) : []).filter(
        ({ id }) => !hiddenIds.includes(id)
    );
    const statuses = getPublicationStatusBadgeOptions({ t: t as ColumnTFunction });

    return (
        <div className="space-y-2">
            <label
                htmlFor={inputId}
                className="font-medium text-sm"
            >
                {label}
            </label>
            <Input
                id={inputId}
                type="search"
                autoComplete="off"
                maxLength={200}
                disabled={isDisabled}
                value={text}
                onChange={({ target }) => {
                    setText(target.value);
                    setPage(1);
                }}
            />
            <div
                aria-live="polite"
                className="text-muted-foreground text-sm"
            >
                {isFetching ? <p>{t(`${ROOT}.searching`)}</p> : null}
                {isEnabled ? null : <p>{t(`${ROOT}.typeMore`)}</p>}
                {isEnabled && data && !isFetching && shown.length === 0 ? (
                    <p>{t(`${ROOT}.noListings`)}</p>
                ) : null}
            </div>
            {readFailure ? (
                <div
                    role="alert"
                    className="space-y-2 text-destructive text-sm"
                >
                    <p>{readFailure.message}</p>
                    {readFailure.canRetry ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void refetch()}
                        >
                            {t('admin-pages.accommodationConversions.retry')}
                        </Button>
                    ) : null}
                </div>
            ) : null}
            <ul className="divide-y rounded-md border empty:hidden">
                {shown.map((listing) => (
                    <li
                        key={listing.id}
                        className="flex items-center justify-between gap-2 p-2 text-sm"
                    >
                        <span>
                            {listing.name}{' '}
                            <span className="text-muted-foreground">
                                {statuses.find(({ value }) => value === listing.publicationStatus)
                                    ?.label ?? ''}
                            </span>
                        </span>
                        {CLOSED_STATUSES.includes(listing.publicationStatus ?? '') ? (
                            <span className="text-muted-foreground text-xs">
                                {t(`${ROOT}.notAllowed`)}
                            </span>
                        ) : (
                            renderAction(listing)
                        )}
                    </li>
                ))}
            </ul>
            {isEnabled && (data?.pagination.totalPages ?? 1) > 1 ? (
                <PageButtons
                    page={page}
                    totalPages={data?.pagination.totalPages ?? 1}
                    onPageChange={setPage}
                />
            ) : null}
        </div>
    );
}
