import type { ConversionPlanUnit } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FieldRow } from '@/features/accommodations/components/units/FieldRow';
import { useTranslations } from '@/hooks/use-translations';
import { SELECT_CLASS } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions.groups';
const OWN_GROUP = 'own';

/** The id of the control that moves a unit: it gets the focus back after the unit changed place. */
export const moveControlId = (unitId: string): string => `conversion-unit-move-${unitId}`;

/** A unit of the plan: its name, and the group it is in. */
export function UnitRow({
    unit,
    listingName,
    error,
    groups,
    canLeave,
    isDisabled,
    onRename,
    onMove,
    onRemove
}: {
    readonly unit: ConversionPlanUnit;
    /** The listing it stands for, or `null` for one added by hand. */
    readonly listingName: string | null;
    readonly error: string | undefined;
    /** Every group it can be in. */
    readonly groups: readonly { readonly id: string; readonly name: string }[];
    /** Whether it can have a group of its own: not when it is alone already. */
    readonly canLeave: boolean;
    readonly isDisabled: boolean;
    readonly onRename: (name: string) => void;
    /** Takes it to a group, or to one of its own with `null`. */
    readonly onMove: (to: string | null) => void;
    readonly onRemove: () => void;
}) {
    const { t } = useTranslations();
    const title = listingName ?? unit.name;
    return (
        <li
            data-testid="conversion-unit"
            className="grid items-start gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-2"
        >
            <FieldRow
                id={`conversion-unit-name-${unit.id}`}
                label={
                    listingName
                        ? t(`${ROOT}.unitNameOf`, { listing: listingName })
                        : t(`${ROOT}.addedUnitName`)
                }
                error={error}
            >
                {(control) => (
                    <Input
                        {...control}
                        autoComplete="off"
                        maxLength={60}
                        disabled={isDisabled}
                        value={unit.name}
                        onChange={({ target }) => onRename(target.value)}
                    />
                )}
            </FieldRow>
            {listingName === null ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="self-end justify-self-start"
                    disabled={isDisabled}
                    onClick={onRemove}
                >
                    {t(`${ROOT}.removeUnit`, { name: unit.name })}
                </Button>
            ) : (
                <FieldRow
                    id={moveControlId(unit.id)}
                    label={t(`${ROOT}.groupOf`, { listing: title })}
                >
                    {(control) => (
                        <select
                            {...control}
                            className={SELECT_CLASS}
                            disabled={isDisabled}
                            value={unit.groupId}
                            onChange={({ target }) =>
                                onMove(target.value === OWN_GROUP ? null : target.value)
                            }
                        >
                            {groups.map(({ id, name }) => (
                                <option
                                    key={id}
                                    value={id}
                                >
                                    {name}
                                </option>
                            ))}
                            {canLeave ? (
                                <option value={OWN_GROUP}>{t(`${ROOT}.ownGroup`)}</option>
                            ) : null}
                        </select>
                    )}
                </FieldRow>
            )}
        </li>
    );
}
