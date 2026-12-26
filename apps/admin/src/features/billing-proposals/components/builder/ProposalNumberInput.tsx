import { Input } from '@/components/ui/input';
import { parseProposalInteger } from '@/features/billing-proposals/lib/proposal-form-numbers';
import { useTranslations } from '@/hooks/use-translations';

/** Controlled numeric editor: pending text lives in the form, including invalid edits. */
export function ProposalNumberInput({
    id,
    value,
    onCommit,
    draft,
    onDraftChange,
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
    readonly draft?: string;
    readonly onDraftChange: (text: string) => void;
    readonly min?: number;
    readonly max?: number;
    readonly nullable?: boolean;
    readonly disabled?: boolean;
    readonly label?: string;
    readonly invalid?: boolean;
    readonly onFocus?: () => void;
}) {
    const { t } = useTranslations();
    const text = draft ?? (value === null ? '' : String(value));
    const parsed = parseProposalInteger({ text, min, max });
    const valid = parsed !== undefined || (draft === undefined && value === null && nullable);
    const error = valid
        ? undefined
        : max === undefined
          ? t('admin-commercial-proposals.builder.validation.numberMinimum', { min })
          : t('admin-commercial-proposals.builder.validation.number', { min, max });
    return (
        <div className="space-y-1">
            <Input
                id={id}
                type="number"
                min={min}
                max={max ?? Number.MAX_SAFE_INTEGER}
                step={1}
                required={!nullable}
                value={text}
                disabled={disabled}
                onFocus={onFocus}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                }}
                aria-label={label}
                aria-invalid={invalid || !valid}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) => onDraftChange(event.target.value)}
                onBlur={() => {
                    if (valid) onCommit(parsed ?? null);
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
