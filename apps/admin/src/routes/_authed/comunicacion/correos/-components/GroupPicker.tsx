/**
 * @file GroupPicker.tsx
 * @description Group choice of the direct email compose screen (HOS-3830): the fixed list, each
 * one with who is in it, and the preview of the chosen one. There are no conditions to write.
 */

import type { DirectEmailSegmentKey } from '@repo/schemas';
import { EmptyState } from '@/components/feedback/EmptyState';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { useTranslations } from '@/hooks/use-translations';
import { GroupAudiencePreview } from './GroupAudiencePreview';
import { useDirectEmailSegments } from './use-direct-email-segments';

/** Props for GroupPicker. */
export interface GroupPickerProps {
    readonly segment: DirectEmailSegmentKey | null;
    readonly onChange: (segment: DirectEmailSegmentKey) => void;
    readonly disabled?: boolean;
}

/**
 * Lists the groups and previews who the chosen one reaches.
 *
 * @param props - GroupPickerProps
 */
export function GroupPicker({ segment, onChange, disabled }: GroupPickerProps) {
    const { t } = useTranslations();
    const { data: segments, isPending, isError, error, refetch } = useDirectEmailSegments();

    return (
        <div className="space-y-4">
            <p className="rounded-md border border-info/30 bg-info/10 px-3 py-2 text-sm">
                {t('admin-direct-email.group.notNewsletter')}
            </p>

            {isPending && (
                <p
                    role="status"
                    className="text-muted-foreground text-sm"
                >
                    {t('admin-direct-email.group.loading')}
                </p>
            )}
            {isError && !segments && (
                <QueryErrorState
                    error={error}
                    title={t('admin-direct-email.group.loadError')}
                    onRetry={() => void refetch()}
                />
            )}
            {segments?.length === 0 && <EmptyState messageKey="admin-direct-email.group.empty" />}
            {segments && segments.length > 0 && (
                <fieldset
                    className="space-y-2"
                    disabled={disabled}
                >
                    <legend className="mb-2 font-medium text-sm">
                        {t('admin-direct-email.group.listLabel')}
                    </legend>
                    {segments.map(({ key, name, description }) => (
                        <div
                            key={key}
                            className="flex items-start gap-3 rounded-md border bg-card px-3 py-2 text-sm"
                        >
                            <input
                                type="radio"
                                id={`direct-email-group-${key}`}
                                name="direct-email-group"
                                className="mt-1"
                                value={key}
                                checked={segment === key}
                                onChange={() => onChange(key)}
                                aria-describedby={`direct-email-group-${key}-description`}
                            />
                            <div>
                                <label
                                    htmlFor={`direct-email-group-${key}`}
                                    className="font-medium"
                                >
                                    {name}
                                </label>
                                <p
                                    id={`direct-email-group-${key}-description`}
                                    className="text-muted-foreground"
                                >
                                    {description}
                                </p>
                            </div>
                        </div>
                    ))}
                </fieldset>
            )}

            {segment && (
                <GroupAudiencePreview
                    key={segment}
                    segment={segment}
                />
            )}
        </div>
    );
}
