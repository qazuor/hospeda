/**
 * @file ModerationReasonInput.tsx
 * @description One-line field for the reason of a moderation decision, with its error.
 */

import { Input } from '@/components/ui/input';
import type { useModerationReason } from '@/hooks/use-moderation-reason';
import { useTranslations } from '@/hooks/use-translations';

/** Props for {@link ModerationReasonInput}. */
export interface ModerationReasonInputProps {
    /** What `useModerationReason()` returned. */
    readonly field: ReturnType<typeof useModerationReason<HTMLInputElement>>;
    readonly label: string;
    readonly placeholder: string;
    readonly disabled: boolean;
    readonly maxLength?: number;
}

/**
 * Renders the reason field and, next to it, the error of a rejection without a reason.
 *
 * @param props - See {@link ModerationReasonInputProps}.
 * @returns The field element.
 */
export function ModerationReasonInput({
    field,
    label,
    placeholder,
    disabled,
    maxLength
}: ModerationReasonInputProps) {
    const { t } = useTranslations();

    return (
        <div className="w-full space-y-1 md:w-72">
            <Input
                aria-describedby={field.isMissing ? field.errorId : undefined}
                aria-invalid={field.isMissing}
                aria-label={label}
                disabled={disabled}
                maxLength={maxLength}
                onChange={(event) => field.changeReason(event.target.value)}
                placeholder={placeholder}
                ref={field.fieldRef}
                type="text"
                value={field.reason}
            />
            {field.isMissing ? (
                <p
                    className="text-destructive text-sm"
                    id={field.errorId}
                    role="alert"
                >
                    {t('admin-pages.moderationDecision.reasonRequired')}
                </p>
            ) : null}
        </div>
    );
}
