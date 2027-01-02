import type { ConversionPlanGroup, OwnerUnits, PriceCurrencyEnum } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FieldRow } from '@/features/accommodations/components/units/FieldRow';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import {
    addUnit,
    type ConversionDraft,
    changeGroupSource,
    listingsOfGroup,
    moveListing,
    removeUnit
} from '../utils/plan-groups';
import { GroupDataDialog } from './GroupDataDialog';
import { PlanBlock, type PlanBlockProps, SELECT_CLASS } from './plan-block';
import { moveControlId, UnitRow } from './UnitRow';

const ROOT = 'admin-pages.accommodationConversions.groups';
const addControlId = (groupId: string): string => `conversion-group-add-${groupId}`;

/** Props of {@link GroupsBlock}. */
export interface GroupsBlockProps extends PlanBlockProps {
    readonly draft: ConversionDraft;
    /** The groups of a target that already is a complex or hotel. */
    readonly existing: OwnerUnits | null;
    readonly currency: PriceCurrencyEnum;
    readonly unitErrors: Readonly<Record<string, string>>;
    readonly onDraftChange: (draft: ConversionDraft) => void;
}

/**
 * The groups of the plan with their units. Equal listings are joined by taking the unit of one to
 * the group of another. The groups the target already has are only shown, and can take a unit.
 */
export function GroupsBlock({
    plan,
    draft,
    facts,
    listings,
    existing,
    currency,
    unitErrors,
    isDisabled,
    onPlanChange,
    onDraftChange
}: GroupsBlockProps) {
    const { t } = useTranslations();
    const [editedId, setEditedId] = useState<string | null>(null);
    const edited = plan.groups.find(({ id }) => id === editedId);
    const nameOf = (id: string) => listings.get(id)?.name ?? id;
    const existingGroups = existing?.groups ?? [];
    const options = [...plan.groups, ...existingGroups].map(({ id, name }) => ({ id, name }));

    // A unit that changes place is drawn again: without this the keyboard would lose it.
    const focusNext = useRef<string | null>(null);
    useEffect(() => {
        if (!focusNext.current) return;
        document.getElementById(focusNext.current)?.focus();
        focusNext.current = null;
    });

    const renderUnits = (groupId: string) =>
        plan.units
            .filter((unit) => unit.groupId === groupId)
            .map((unit) => (
                <UnitRow
                    key={unit.id}
                    unit={unit}
                    listingName={unit.sourceListingId ? nameOf(unit.sourceListingId) : null}
                    error={unitErrors[unit.id]}
                    groups={options}
                    canLeave={
                        existingGroups.some(({ id }) => id === groupId) ||
                        listingsOfGroup({ plan, groupId }).length > 1
                    }
                    isDisabled={isDisabled}
                    onRename={(name) =>
                        onPlanChange({
                            ...plan,
                            units: plan.units.map((one) =>
                                one.id === unit.id ? { ...one, name } : one
                            )
                        })
                    }
                    onMove={(to) => {
                        const listingId = unit.sourceListingId;
                        if (!listingId) return;
                        focusNext.current = moveControlId(unit.id);
                        onDraftChange(moveListing({ draft, facts, listingId, to }));
                    }}
                    onRemove={() => {
                        focusNext.current = addControlId(groupId);
                        onPlanChange(removeUnit({ plan, unitId: unit.id }));
                    }}
                />
            ));

    return (
        <PlanBlock
            title={t(`${ROOT}.title`)}
            hint={t(`${ROOT}.${existing ? 'existingHint' : 'hint'}`)}
        >
            {existingGroups.map((group) => (
                <article
                    key={group.id}
                    aria-label={group.name}
                    className="space-y-3 rounded-md border border-dashed p-3"
                >
                    <h3 className="font-medium">{group.name}</h3>
                    <p className="text-muted-foreground text-sm">{t(`${ROOT}.untouched`)}</p>
                    <p className="text-sm">
                        {t(`${ROOT}.currentUnits`, {
                            names: group.units.map(({ name }) => name).join(', ')
                        })}
                    </p>
                    <ul className="space-y-2">{renderUnits(group.id)}</ul>
                </article>
            ))}
            {plan.groups.map((group) => {
                const members = listingsOfGroup({ plan, groupId: group.id });
                return (
                    <article
                        key={group.id}
                        aria-label={group.name}
                        className="space-y-3 rounded-md border p-3"
                    >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <h3 className="font-medium">{group.name}</h3>
                                <GroupFacts
                                    group={group}
                                    correction={plan.priceCorrections.find(
                                        ({ listingId }) => listingId === group.sourceListingId
                                    )}
                                />
                            </div>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isDisabled}
                                onClick={() => setEditedId(group.id)}
                            >
                                {t(`${ROOT}.edit`, { name: group.name })}
                            </Button>
                        </div>
                        {members.length > 1 ? (
                            <FieldRow
                                id={`conversion-group-source-${group.id}`}
                                label={t(`${ROOT}.source`, { name: group.name })}
                                hint={t(`${ROOT}.sourceHint`)}
                            >
                                {(control) => (
                                    <select
                                        {...control}
                                        className={SELECT_CLASS}
                                        disabled={isDisabled}
                                        value={group.sourceListingId}
                                        onChange={({ target }) =>
                                            onDraftChange(
                                                changeGroupSource({
                                                    draft,
                                                    facts,
                                                    groupId: group.id,
                                                    listingId: target.value
                                                })
                                            )
                                        }
                                    >
                                        {members.map((id) => (
                                            <option
                                                key={id}
                                                value={id}
                                            >
                                                {nameOf(id)}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </FieldRow>
                        ) : null}
                        <ul className="space-y-2">{renderUnits(group.id)}</ul>
                        {facts.isExistingTarget ? null : (
                            <Button
                                id={addControlId(group.id)}
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isDisabled}
                                onClick={() => onPlanChange(addUnit({ plan, groupId: group.id }))}
                            >
                                {t(`${ROOT}.addUnit`, { name: group.name })}
                            </Button>
                        )}
                    </article>
                );
            })}
            {edited ? (
                <GroupDataDialog
                    // Without a price nothing says the currency yet: it is the common one.
                    group={edited.priceMinor === null ? { ...edited, currency } : edited}
                    isHotel={plan.family === 'HOTEL'}
                    unitNoun={plan.unitNoun}
                    onClose={() => setEditedId(null)}
                    onSave={(group) =>
                        onPlanChange({
                            ...plan,
                            groups: plan.groups.map((one) => (one.id === group.id ? group : one))
                        })
                    }
                />
            ) : null}
        </PlanBlock>
    );
}

/** The price and the size of a group, in one line, and whether a corrected price replaces its own. */
function GroupFacts({
    group,
    correction
}: {
    readonly group: ConversionPlanGroup;
    readonly correction:
        | { readonly priceMinor: number; readonly currency: PriceCurrencyEnum }
        | undefined;
}) {
    const { t } = useTranslations();
    const { priceMinor, currency } = correction ?? group;
    const value = (amount: number | null) => amount ?? t(`${ROOT}.missing`);
    return (
        <div className="text-muted-foreground text-sm">
            <p>
                {[
                    t(`${ROOT}.price`, {
                        price:
                            priceMinor === null
                                ? t(`${ROOT}.missing`)
                                : formatMinorUnits({ amountMinor: priceMinor, currency })
                    }),
                    t(`${ROOT}.${group.saleMode === 'BED' ? 'bedCapacity' : 'capacity'}`, {
                        value: value(group.capacity)
                    }),
                    t(`${ROOT}.bedrooms`, { value: value(group.bedrooms) }),
                    group.bathroomKind === 'SHARED'
                        ? t(`${ROOT}.sharedBathroom`)
                        : t(`${ROOT}.bathrooms`, { value: value(group.bathrooms) })
                ].join(' · ')}
            </p>
            {correction ? <p>{t(`${ROOT}.correctedPrice`)}</p> : null}
        </div>
    );
}
