import {
    ACCOMMODATION_CONVERSION_TARGET_FAMILIES,
    ACCOMMODATION_TYPES_BY_FAMILY,
    type ConversionPlan
} from '@repo/schemas';
import { FieldRow } from '@/features/accommodations/components/units/FieldRow';
import { UNIT_NOUNS_BY_FAMILY } from '@/features/accommodations/utils/create-family';
import { useTranslations } from '@/hooks/use-translations';
import { changeFamily } from '../utils/plan-edits';
import { PlanBlock, type PlanBlockProps, SELECT_CLASS } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions';
const TEXTS = ['name', 'summary', 'description'] as const;

/** The category, the class, the word for the units and where the texts come from. */
export function CategoryBlock({ plan, facts, listings, isDisabled, onPlanChange }: PlanBlockProps) {
    const { t } = useTranslations();
    const typeOf = (type: ConversionPlan['type']) => t(`${ROOT}.types.${type}` as never);
    const nounOf = (noun: ConversionPlan['unitNoun']) =>
        t(`accommodation-units.unit_noun.${noun}.plural`);

    if (facts.isExistingTarget) {
        return (
            <PlanBlock
                title={t(`${ROOT}.category.title`)}
                hint={t(`${ROOT}.category.existing`)}
            >
                <p className="text-sm">
                    {[
                        t(`${ROOT}.families.${plan.family}`),
                        typeOf(plan.type),
                        nounOf(plan.unitNoun)
                    ].join(' · ')}
                </p>
            </PlanBlock>
        );
    }

    return (
        <PlanBlock
            title={t(`${ROOT}.category.title`)}
            hint={t(`${ROOT}.category.hint`)}
        >
            <div className="grid gap-4 sm:grid-cols-3">
                <FieldRow
                    id="conversion-family"
                    label={t(`${ROOT}.category.family`)}
                >
                    {(control) => (
                        <select
                            {...control}
                            className={SELECT_CLASS}
                            disabled={isDisabled}
                            value={plan.family}
                            onChange={({ target }) =>
                                onPlanChange(
                                    changeFamily({
                                        plan,
                                        family: target.value === 'HOTEL' ? 'HOTEL' : 'COMPLEX'
                                    })
                                )
                            }
                        >
                            {ACCOMMODATION_CONVERSION_TARGET_FAMILIES.map((family) => (
                                <option
                                    key={family}
                                    value={family}
                                >
                                    {t(`${ROOT}.families.${family}`)}
                                </option>
                            ))}
                        </select>
                    )}
                </FieldRow>
                <FieldRow
                    id="conversion-type"
                    label={t(`${ROOT}.category.type`)}
                >
                    {(control) => (
                        <select
                            {...control}
                            className={SELECT_CLASS}
                            disabled={isDisabled}
                            value={plan.type}
                            onChange={({ target }) =>
                                onPlanChange({
                                    ...plan,
                                    type: target.value as ConversionPlan['type']
                                })
                            }
                        >
                            {ACCOMMODATION_TYPES_BY_FAMILY[plan.family].map((type) => (
                                <option
                                    key={type}
                                    value={type}
                                >
                                    {typeOf(type)}
                                </option>
                            ))}
                        </select>
                    )}
                </FieldRow>
                <FieldRow
                    id="conversion-noun"
                    label={t(`${ROOT}.category.noun`)}
                >
                    {(control) => (
                        <select
                            {...control}
                            className={SELECT_CLASS}
                            disabled={isDisabled}
                            value={plan.unitNoun}
                            onChange={({ target }) =>
                                onPlanChange({
                                    ...plan,
                                    unitNoun: target.value as ConversionPlan['unitNoun']
                                })
                            }
                        >
                            {UNIT_NOUNS_BY_FAMILY[plan.family].map((noun) => (
                                <option
                                    key={noun}
                                    value={noun}
                                >
                                    {nounOf(noun)}
                                </option>
                            ))}
                        </select>
                    )}
                </FieldRow>
            </div>
            {facts.listings.size > 1 ? (
                <div className="grid gap-4 sm:grid-cols-3">
                    {TEXTS.map((field) => (
                        <FieldRow
                            key={field}
                            id={`conversion-text-${field}`}
                            label={t(`${ROOT}.texts.${field}`)}
                            hint={
                                <span className="line-clamp-4">
                                    {listings.get(plan.texts[field])?.[field]}
                                </span>
                            }
                        >
                            {(control) => (
                                <select
                                    {...control}
                                    className={SELECT_CLASS}
                                    disabled={isDisabled}
                                    value={plan.texts[field]}
                                    onChange={({ target }) =>
                                        onPlanChange({
                                            ...plan,
                                            texts: { ...plan.texts, [field]: target.value }
                                        })
                                    }
                                >
                                    {[...facts.listings.keys()].map((id) => (
                                        <option
                                            key={id}
                                            value={id}
                                        >
                                            {listings.get(id)?.name ?? id}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </FieldRow>
                    ))}
                </div>
            ) : null}
        </PlanBlock>
    );
}
