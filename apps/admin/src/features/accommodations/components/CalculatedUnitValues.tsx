import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { AccommodationCore } from '../schemas/accommodation-client.schema';

/** Props of {@link CalculatedUnitValues}. */
export interface CalculatedUnitValuesProps {
    /** A complex or hotel. */
    readonly accommodation: Pick<AccommodationCore, 'id' | 'extraInfo' | 'unitCount' | 'unitNoun'>;
    /** The cheapest price, already formatted; `null` when no unit gives one. */
    readonly formattedPrice: string | null;
}

/**
 * Price and capacity of a complex or hotel (HOS-55). They come from its units, so they are only
 * shown: the API refuses to write them on the listing.
 */
export function CalculatedUnitValues({ accommodation, formattedPrice }: CalculatedUnitValuesProps) {
    const { t } = useTranslations();
    const { id: accommodationId, extraInfo, unitCount, unitNoun } = accommodation;
    const noun =
        unitCount !== undefined && unitNoun
            ? t(
                  `accommodation-units.unit_noun.${unitNoun}.${unitCount === 1 ? 'singular' : 'plural'}`
              )
            : '';

    const rows = [
        { id: 'from', value: formattedPrice },
        { id: 'units', value: unitCount === undefined ? null : `${unitCount} ${noun}`.trim() },
        { id: 'capacity', value: extraInfo?.capacity },
        { id: 'bedrooms', value: extraInfo?.bedrooms },
        { id: 'bathrooms', value: extraInfo?.bathrooms },
        { id: 'beds', value: extraInfo?.beds }
    ] as const;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-lg">
                    {t('admin-pages.accommodations.pricing.calculated.title')}
                </CardTitle>
                <p className="text-muted-foreground text-sm">
                    {t('admin-pages.accommodations.pricing.calculated.note')}
                </p>
            </CardHeader>
            <CardContent>
                <dl className="grid gap-4 sm:grid-cols-2">
                    {rows.map(({ id, value }) => (
                        <div key={id}>
                            <dt className="text-muted-foreground text-sm">
                                {t(`admin-pages.accommodations.pricing.calculated.${id}`)}
                            </dt>
                            <dd className="font-semibold text-lg">{value ?? '—'}</dd>
                        </div>
                    ))}
                </dl>
                <PermissionGate permissions={[PermissionEnum.ACCOMMODATION_VIEW_ALL]}>
                    <Link
                        to={ADMIN_ROUTES.accommodations.units}
                        params={{ id: accommodationId }}
                        className="mt-4 inline-block text-primary text-sm underline"
                    >
                        {t('admin-pages.accommodations.pricing.calculated.editUnits')}
                    </Link>
                </PermissionGate>
            </CardContent>
        </Card>
    );
}
