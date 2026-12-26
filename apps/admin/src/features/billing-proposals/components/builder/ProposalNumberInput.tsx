import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { useTranslations } from '@/hooks/use-translations';

/** A numeric editor that retains unfinished text until blur or Enter. */
export function ProposalNumberInput({
    id,
    value,
    onCommit,
    min = 0,
    max,
    nullable = false,
    disabled,
    label,
    invalid = false,
    onFocus
}: {
    readonly id: string;
    readonly value: number | null;
    readonly onCommit: (value: number | null) => void;
    readonly min?: number;
    readonly max?: number;
    readonly nullable?: boolean;
    readonly disabled?: boolean;
    readonly label?: string;
    readonly invalid?: boolean;
    readonly onFocus?: () => void;
}) {
    const { t } = useTranslations();
    const [draft, setDraft] = useState({
        source: value,
        text: value === null ? '' : String(value)
    });
    if (draft.source !== value)
        setDraft({ source: value, text: value === null ? '' : String(value) });
    const parsed = draft.text === '' ? null : Number(draft.text);
    const valid =
        parsed === null
            ? nullable
            : Number.isSafeInteger(parsed) && parsed >= min && (max === undefined || parsed <= max);
    const error = valid
        ? undefined
        : t('admin-commercial-proposals.builder.validation.number', { min, max: max ?? '∞' });
    return (
        <div className="space-y-1">
            <Input
                id={id}
                type="number"
                min={min}
                max={max ?? Number.MAX_SAFE_INTEGER}
                step={1}
                required={!nullable}
                value={draft.text}
                disabled={disabled}
                onFocus={onFocus}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                }}
                aria-label={label}
                aria-invalid={invalid || !valid}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) => setDraft({ source: value, text: event.target.value })}
                onBlur={() => {
                    if (valid) onCommit(parsed);
                }}
            />
            {error ? (
                <p
                    id={`${id}-error`}
                    className="text-destructive text-sm"
                >
                    {error}
                </p>
            ) : null}
        </div>
    );
}
