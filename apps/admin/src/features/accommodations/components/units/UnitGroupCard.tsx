import { formatCurrency } from '@repo/i18n';
import type { OwnerListedUnitGroup, OwnerUnit } from '@repo/schemas';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { describeMissing } from '../../utils/unit-errors';

const ROOT = 'admin-pages.accommodations.units';

const STATUS_VARIANTS = {
    DRAFT: 'outline',
    PUBLISHED: 'success',
    STORED: 'secondary'
} as const satisfies Record<OwnerUnit['status'], string>;

/** What the team can do with a group and its units. */
export interface UnitGroupActions {
    readonly editGroup: () => void;
    readonly deleteGroup: () => void;
    readonly addUnits: () => void;
    readonly publish: (unitIds: readonly string[]) => void;
    readonly hide: (unit: OwnerUnit) => void;
    readonly setRepair: (unit: OwnerUnit) => void;
    readonly rename: (unit: OwnerUnit) => void;
    readonly deleteUnit: (unit: OwnerUnit) => void;
}

/** Props of {@link UnitGroupCard}. */
export interface UnitGroupCardProps {
    readonly group: OwnerListedUnitGroup;
    /** How many units it has, with the word of the listing. */
    readonly countLabel: string;
    /** `null` for who can only look: a button that always fails is worse than none. */
    readonly actions: UnitGroupActions | null;
    /** Units only go out with a published listing. */
    readonly isListingPublished: boolean;
    /** A change is on its way. */
    readonly isBusy: boolean;
}

/** A group of a complex or hotel with its units and their state, for the team (HOS-55). */
export function UnitGroupCard({
    group,
    countLabel,
    actions,
    isListingPublished,
    isBusy
}: UnitGroupCardProps) {
    const { t, tPlural, locale } = useTranslations();
    const missingId = `unit-group-missing-${group.id}`;
    const isByBed = group.saleMode === 'BED';
    const canPublish = isListingPublished && group.missing.length === 0;
    const unpublished = group.units.filter(({ status }) => status !== 'PUBLISHED');

    const facts = [
        group.price === null
            ? t(`${ROOT}.facts.noPrice`)
            : t(`${ROOT}.facts.${isByBed ? 'perBed' : 'perNight'}`, {
                  price: formatCurrency({ value: group.price, locale, currency: group.currency })
              }),
        group.capacity === null
            ? null
            : tPlural(`${ROOT}.facts.${isByBed ? 'bedsForSale' : 'people'}`, group.capacity),
        group.bedrooms === null ? null : tPlural(`${ROOT}.facts.bedrooms`, group.bedrooms),
        group.bathroomKind === 'SHARED'
            ? t(`${ROOT}.facts.sharedBathroom`)
            : group.bathrooms === null
              ? null
              : tPlural(`${ROOT}.facts.bathrooms`, group.bathrooms),
        ...group.beds.map(({ kind, count }) =>
            t(`${ROOT}.facts.bed`, {
                kind: t(`accommodation-units.editor.form.beds.kinds.${kind}`),
                count
            })
        ),
        group.areaM2 === null ? null : t(`${ROOT}.facts.area`, { area: group.areaM2 })
    ].filter((fact) => fact !== null);

    /** A button whose name also says what it acts on. */
    const action = (
        key: 'publish' | 'hide' | 'startRepair' | 'endRepair' | 'rename' | 'delete',
        name: string,
        onClick: () => void,
        disabled = false
    ) => (
        <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isBusy || disabled}
            aria-label={t(`${ROOT}.actions.${key}Named`, { name })}
            aria-describedby={key === 'publish' && group.missing.length > 0 ? missingId : undefined}
            onClick={onClick}
        >
            {t(`${ROOT}.actions.${key}`)}
        </Button>
    );
    const groupAction = (
        key: 'editGroup' | 'addUnits' | 'publishAll' | 'deleteGroup',
        onClick: () => void
    ) => (
        <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            aria-label={t(`${ROOT}.actions.${key}Named`, { name: group.name })}
            onClick={onClick}
        >
            {t(`${ROOT}.actions.${key}`)}
        </Button>
    );

    return (
        <Card data-testid={`unit-group-${group.id}`}>
            <CardHeader className="gap-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <CardTitle className="text-lg">{group.name}</CardTitle>
                        <p className="text-muted-foreground text-sm">{countLabel}</p>
                    </div>
                    {actions ? (
                        <div className="flex flex-wrap gap-2">
                            {groupAction('editGroup', actions.editGroup)}
                            {groupAction('addUnits', actions.addUnits)}
                            {canPublish && unpublished.length > 1
                                ? groupAction('publishAll', () =>
                                      actions.publish(unpublished.map(({ id }) => id))
                                  )
                                : null}
                            {groupAction('deleteGroup', actions.deleteGroup)}
                        </div>
                    ) : null}
                </div>
                <p className="text-sm">{facts.join(' · ')}</p>
                {group.missing.length > 0 ? (
                    <p
                        id={missingId}
                        className="text-sm text-warning"
                    >
                        {t(`${ROOT}.facts.missing`, {
                            fields: describeMissing({ missing: group.missing, t, isByBed })
                        })}
                        {group.missing.includes('photo')
                            ? ` ${t(`${ROOT}.facts.photoByOwner`)}`
                            : null}
                    </p>
                ) : null}
            </CardHeader>
            <CardContent>
                <ul className="divide-y">
                    {group.units.map((unit) => (
                        <li
                            key={unit.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{unit.name}</span>
                                <Badge variant={STATUS_VARIANTS[unit.status]}>
                                    {t(`${ROOT}.status.${unit.status}`)}
                                </Badge>
                                {unit.outOfService ? (
                                    <Badge variant="destructive">
                                        {t(`${ROOT}.status.repair`)}
                                    </Badge>
                                ) : null}
                            </div>
                            {actions ? (
                                <div className="flex flex-wrap gap-1">
                                    {unit.status === 'PUBLISHED'
                                        ? action('hide', unit.name, () => actions.hide(unit))
                                        : action(
                                              'publish',
                                              unit.name,
                                              () => actions.publish([unit.id]),
                                              !canPublish
                                          )}
                                    {action(
                                        unit.outOfService ? 'endRepair' : 'startRepair',
                                        unit.name,
                                        () => actions.setRepair(unit)
                                    )}
                                    {action('rename', unit.name, () => actions.rename(unit))}
                                    {action('delete', unit.name, () => actions.deleteUnit(unit))}
                                </div>
                            ) : null}
                        </li>
                    ))}
                </ul>
            </CardContent>
        </Card>
    );
}
