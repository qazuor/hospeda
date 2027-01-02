import { type ConversionAdminDetail, ConversionPlanSchema } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import { PlanBlock } from './plan-block';

const ROOT = 'admin-pages.accommodationConversions';

/** The plan of a closed conversion, or of one that cannot be prepared. Nothing can be changed. */
export function ConversionSummary({ detail }: { readonly detail: ConversionAdminDetail }) {
    const { t } = useTranslations();
    const parsed = ConversionPlanSchema.safeParse(detail.plan);
    if (!parsed.success) {
        return (
            <p className="text-muted-foreground text-sm">
                {t(`${ROOT}.summary.${detail.plan === null ? 'none' : 'unreadable'}`)}
            </p>
        );
    }
    const plan = parsed.data;
    const nameOf = (id: string) => detail.listings.find((one) => one.id === id)?.name ?? id;
    const groupNames = new Map<string, string>(plan.groups.map(({ id, name }) => [id, name]));
    return (
        <PlanBlock
            title={t(`${ROOT}.summary.title`)}
            hint={t(`${ROOT}.families.${plan.family}`)}
        >
            <ul className="space-y-1 text-sm">
                {plan.units.map(({ id, name, groupId, sourceListingId }) => (
                    <li key={id}>
                        {t(`${ROOT}.summary.${sourceListingId ? 'unit' : 'addedUnit'}`, {
                            name,
                            group: groupNames.get(groupId) ?? t(`${ROOT}.summary.existingGroup`),
                            listing: sourceListingId ? nameOf(sourceListingId) : ''
                        })}
                    </li>
                ))}
            </ul>
            <ul className="space-y-1 text-sm">
                {plan.verifiedAddresses.map(({ listingId, street, number, reason }) => (
                    <li key={`address-${listingId}`}>
                        {nameOf(listingId)}:{' '}
                        {t(`${ROOT}.addresses.verified`, {
                            address: `${street} ${number}`,
                            reason
                        })}
                    </li>
                ))}
                {plan.priceCorrections.map(({ listingId, priceMinor, currency, reason }) => (
                    <li key={`price-${listingId}`}>
                        {nameOf(listingId)}:{' '}
                        {t(`${ROOT}.prices.corrected`, {
                            price: formatMinorUnits({ amountMinor: priceMinor, currency }),
                            reason
                        })}
                    </li>
                ))}
            </ul>
        </PlanBlock>
    );
}
