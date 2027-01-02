import { INTEGRATION_EVENT_TYPES, type IntegrationEventType } from '@repo/schemas';
import { FieldError } from './FieldError';

/** Props of {@link EventTypeCheckboxes}. */
export type EventTypeCheckboxesProps = {
    readonly value: readonly IntegrationEventType[];
    readonly onChange: (next: IntegrationEventType[]) => void;
    readonly disabled?: boolean;
    readonly idPrefix: string;
    /** Form path; the first box carries it so a blocked save can focus the group. */
    readonly name?: string;
    readonly groupLabel?: string;
    readonly error?: string;
};

/**
 * Multi-select of the closed v1 event type catalog, rendered as a checkbox grid.
 * The event type names are wire identifiers (contract v1), so they are not
 * translated.
 */
export function EventTypeCheckboxes({
    value,
    onChange,
    disabled = false,
    idPrefix,
    name,
    groupLabel,
    error
}: EventTypeCheckboxesProps) {
    const toggle = (type: IntegrationEventType, checked: boolean) => {
        const next = new Set(value);
        if (checked) next.add(type);
        else next.delete(type);
        onChange(INTEGRATION_EVENT_TYPES.filter((candidate) => next.has(candidate)));
    };

    return (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {INTEGRATION_EVENT_TYPES.map((type, index) => (
                <label
                    key={type}
                    htmlFor={`${idPrefix}-${type}`}
                    className="flex items-center gap-2 text-sm"
                >
                    <input
                        id={`${idPrefix}-${type}`}
                        type="checkbox"
                        {...(name && index === 0
                            ? {
                                  name,
                                  'aria-invalid': Boolean(error),
                                  'aria-describedby': error ? `${idPrefix}-error` : undefined,
                                  'aria-label': error ? `${groupLabel}: ${type}` : undefined
                              }
                            : {})}
                        data-testid={`${idPrefix}-${type}`}
                        checked={value.includes(type)}
                        disabled={disabled}
                        onChange={(event) => toggle(type, event.target.checked)}
                    />
                    <code>{type}</code>
                </label>
            ))}
            <FieldError
                id={`${idPrefix}-error`}
                message={error}
            />
        </div>
    );
}
