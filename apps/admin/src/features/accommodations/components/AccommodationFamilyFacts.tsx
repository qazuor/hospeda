import {
    type AccommodationFamily,
    PermissionEnum,
    type PublicationStatusEnum,
    resolveUnitNoun,
    type UnitNoun
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { canEditListing } from '@/features/listing/config/listing-moderation-actions';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useHasAllPermissions } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { getAccommodationFamilyBadgeOptions } from '../config/accommodation-family-options';
import { useSetUnitNoun } from '../hooks/useAccommodationUnits';
import { UNIT_NOUNS_BY_FAMILY } from '../utils/create-family';
import { describeUnitError } from '../utils/unit-errors';

const ROOT = 'admin-pages.accommodations.family';

/** Props of {@link AccommodationFamilyFacts}. */
export interface AccommodationFamilyFactsProps {
    readonly accommodationId: string;
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun | null | undefined;
    readonly publicationStatus: PublicationStatusEnum | null | undefined;
}

/**
 * The category of a listing that exists (HOS-55). It is only told: the edit never sends it, and the
 * API refuses it, because changing it is a conversion. The word for the units can change, by its
 * own route and apart from the rest of the form.
 */
export function AccommodationFamilyFacts({
    accommodationId,
    family,
    unitNoun,
    publicationStatus
}: AccommodationFamilyFactsProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const selectId = useId();
    const setNoun = useSetUnitNoun({ accommodationId });
    const [chosen, setChosen] = useState<UnitNoun | null>(null);
    const [error, setError] = useState<string | null>(null);
    const hasPermission = useHasAllPermissions([
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
    ]);
    const canConvert = useHasAllPermissions([PermissionEnum.ACCOMMODATION_CONVERT]);
    const nouns = UNIT_NOUNS_BY_FAMILY[family];
    const nameOf = (noun: UnitNoun): string => t(`accommodation-units.unit_noun.${noun}.plural`);
    const saved = family === 'SINGLE' || !unitNoun ? null : resolveUnitNoun({ family, unitNoun });
    const value = chosen ?? saved;
    const canChoose = nouns.length > 1 && hasPermission && canEditListing({ publicationStatus });

    // The listing is read again after saving: until then it still has the previous word.
    const isSaved = value === (setNoun.isSuccess ? setNoun.variables : saved);

    async function save(): Promise<void> {
        if (!chosen) return;
        setError(null);
        try {
            await setNoun.mutateAsync(chosen);
            addToast({ message: t(`${ROOT}.nounSaved`), variant: 'success' });
        } catch (reason) {
            setError(describeUnitError({ error: reason, t }).message);
        }
    }

    return (
        <dl
            data-testid="accommodation-family"
            className="mt-4 space-y-3 rounded-lg border bg-muted/50 p-4 text-sm"
        >
            <div>
                <dt className="text-muted-foreground">{t(`${ROOT}.label`)}</dt>
                <dd className="font-medium">
                    {
                        getAccommodationFamilyBadgeOptions({ t }).find(
                            (option) => option.value === family
                        )?.label
                    }
                </dd>
                <dd className="text-muted-foreground text-xs">{t(`${ROOT}.readOnly`)}</dd>
                {canConvert ? (
                    <dd className="text-xs">
                        <Link
                            to={ADMIN_ROUTES.accommodationConversions.list}
                            className="underline"
                        >
                            {t(`${ROOT}.conversion`)}
                        </Link>
                    </dd>
                ) : null}
            </div>
            {saved && value ? (
                <div>
                    <dt className="text-muted-foreground">
                        {canChoose ? (
                            <Label htmlFor={selectId}>{t(`${ROOT}.noun`)}</Label>
                        ) : (
                            t(`${ROOT}.noun`)
                        )}
                    </dt>
                    {canChoose ? (
                        <dd className="mt-1 flex flex-wrap items-center gap-2">
                            <select
                                id={selectId}
                                className="h-10 rounded-md border border-input bg-background px-3"
                                value={value}
                                disabled={setNoun.isPending}
                                aria-describedby={`${selectId}-hint`}
                                onChange={({ target }) => {
                                    const noun = nouns.find((one) => one === target.value);
                                    setChosen(noun ?? null);
                                }}
                            >
                                {[...new Set([saved, ...nouns])].map((noun) => (
                                    <option
                                        key={noun}
                                        value={noun}
                                    >
                                        {nameOf(noun)}
                                    </option>
                                ))}
                            </select>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isSaved || setNoun.isPending}
                                onClick={() => void save()}
                            >
                                {t(`${ROOT}.${setNoun.isPending ? 'savingNoun' : 'saveNoun'}`)}
                            </Button>
                        </dd>
                    ) : (
                        <dd className="font-medium">{nameOf(saved)}</dd>
                    )}
                    <dd
                        id={`${selectId}-hint`}
                        className="mt-1 text-muted-foreground text-xs"
                    >
                        {t(`${ROOT}.${canChoose ? 'nounHint' : 'nounReadOnly'}`)}
                    </dd>
                    {error ? (
                        <dd
                            role="alert"
                            className="text-destructive"
                        >
                            {error}
                        </dd>
                    ) : null}
                </div>
            ) : null}
        </dl>
    );
}
