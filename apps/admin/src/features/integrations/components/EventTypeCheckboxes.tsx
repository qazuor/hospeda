import { INTEGRATION_EVENT_TYPES, type IntegrationEventType } from '@repo/schemas';

/** Props of {@link EventTypeCheckboxes}. */
export type EventTypeCheckboxesProps = {
    readonly value: readonly IntegrationEventType[];
    readonly onChange: (next: IntegrationEventType[]) => void;
    readonly disabled?: boolean;
    readonly idPrefix: string;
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
    idPrefix
}: EventTypeCheckboxesProps) {
    const toggle = (type: IntegrationEventType, checked: boolean) => {
        const next = new Set(value);
        if (checked) next.add(type);
        else next.delete(type);
        onChange(INTEGRATION_EVENT_TYPES.filter((candidate) => next.has(candidate)));
    };

    return (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {INTEGRATION_EVENT_TYPES.map((type) => (
                <label
                    key={type}
                    htmlFor={`${idPrefix}-${type}`}
                    className="flex items-center gap-2 text-sm"
                >
                    <input
                        id={`${idPrefix}-${type}`}
                        type="checkbox"
                        data-testid={`${idPrefix}-${type}`}
                        checked={value.includes(type)}
                        disabled={disabled}
                        onChange={(event) => toggle(type, event.target.checked)}
                    />
                    <code>{type}</code>
                </label>
            ))}
        </div>
    );
}
