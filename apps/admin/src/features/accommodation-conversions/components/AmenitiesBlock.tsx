import type { ConversionPlan, ConversionPlanAmenity } from '@repo/schemas';
import { translateAmenityName } from '@/components/entity-form/fields/entity-selects/utils/amenity-api.utils';
import { translateFeatureName } from '@/components/entity-form/fields/entity-selects/utils/feature-api.utils';
import { useTranslations } from '@/hooks/use-translations';
import { placeAmenity } from '../utils/plan-edits';
import { NewMark, PlanBlock, type PlanBlockProps } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions';
const CHOICE_CLASS = 'flex items-center gap-2 text-sm';

/** Which amenities are of the whole place and which of the units of some groups. */
export function AmenitiesBlock({
    plan,
    facts,
    listings,
    newIds,
    isDisabled,
    onPlanChange
}: PlanBlockProps & { readonly newIds: ReadonlySet<string> }) {
    const { t } = useTranslations();
    const slugs = new Map(
        [...listings.values()].flatMap(({ amenities }) =>
            amenities.map(({ id, slug }) => [id, slug] as const)
        )
    );
    const place = (amenity: ConversionPlanAmenity, groupIds: readonly string[] | null) =>
        onPlanChange(placeAmenity({ plan, amenityId: amenity.amenityId, groupIds }));

    return (
        <PlanBlock
            title={t(`${ROOT}.amenities.title`)}
            hint={t(`${ROOT}.amenities.${facts.isExistingTarget ? 'existingHint' : 'hint'}`)}
        >
            {plan.amenities.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t(`${ROOT}.amenities.empty`)}</p>
            ) : null}
            <div className="grid gap-3 md:grid-cols-2">
                {plan.amenities.map((amenity) => {
                    const chosen = amenity.scope === 'UNIT' ? amenity.groupIds : [];
                    return (
                        <fieldset
                            key={amenity.amenityId}
                            disabled={isDisabled}
                            className="space-y-1 rounded-md border p-3"
                        >
                            <legend className="px-1 font-medium text-sm">
                                {translateAmenityName(
                                    slugs.get(amenity.amenityId) ?? amenity.amenityId
                                )}{' '}
                                {newIds.has(amenity.amenityId) ? <NewMark /> : null}
                            </legend>
                            {facts.isExistingTarget ? null : (
                                <label className={CHOICE_CLASS}>
                                    <input
                                        type="checkbox"
                                        checked={amenity.scope === 'ALL'}
                                        onChange={({ target }) =>
                                            place(amenity, target.checked ? null : groupIdsOf(plan))
                                        }
                                    />
                                    {t(`${ROOT}.amenities.all`)}
                                </label>
                            )}
                            {amenity.scope === 'UNIT'
                                ? plan.groups.map(({ id, name }) => {
                                      const isChosen = chosen.includes(id);
                                      return (
                                          <label
                                              key={id}
                                              className={CHOICE_CLASS}
                                          >
                                              <input
                                                  type="checkbox"
                                                  checked={isChosen}
                                                  // Of no group it would be lost.
                                                  disabled={isChosen && chosen.length === 1}
                                                  onChange={() =>
                                                      place(
                                                          amenity,
                                                          isChosen
                                                              ? chosen.filter((one) => one !== id)
                                                              : [...chosen, id]
                                                      )
                                                  }
                                              />
                                              {name}
                                          </label>
                                      );
                                  })
                                : null}
                        </fieldset>
                    );
                })}
            </div>
        </PlanBlock>
    );
}

const groupIdsOf = ({ groups }: ConversionPlan): readonly string[] => groups.map(({ id }) => id);

/** The features of the origins that can be added to the listing that stays. */
export function FeaturesBlock({ plan, facts, listings, isDisabled, onPlanChange }: PlanBlockProps) {
    const { t } = useTranslations();
    const own = new Set(listings.get(facts.targetId)?.features.map(({ id }) => id));
    const offered = new Map<string, { readonly slug: string; readonly names: readonly string[] }>();
    for (const { name, features } of listings.values()) {
        for (const { id, slug } of features) {
            if (own.has(id)) continue;
            offered.set(id, { slug, names: [...(offered.get(id)?.names ?? []), name] });
        }
    }
    if (facts.isExistingTarget || offered.size === 0) return null;
    const added = new Set<string>(plan.addedFeatureIds);
    return (
        <PlanBlock
            title={t(`${ROOT}.features.title`)}
            hint={t(`${ROOT}.features.hint`)}
        >
            <ul className="grid gap-2 md:grid-cols-2">
                {[...offered].map(([id, { slug, names }]) => (
                    <li key={id}>
                        <label className={CHOICE_CLASS}>
                            <input
                                type="checkbox"
                                checked={added.has(id)}
                                disabled={isDisabled}
                                onChange={({ target }) =>
                                    onPlanChange({
                                        ...plan,
                                        addedFeatureIds: target.checked
                                            ? [
                                                  ...plan.addedFeatureIds,
                                                  id as ConversionPlan['addedFeatureIds'][number]
                                              ]
                                            : plan.addedFeatureIds.filter((one) => one !== id)
                                    })
                                }
                            />
                            {t(`${ROOT}.features.of`, {
                                feature: translateFeatureName(slug),
                                listings: names.join(', ')
                            })}
                        </label>
                    </li>
                ))}
            </ul>
        </PlanBlock>
    );
}
