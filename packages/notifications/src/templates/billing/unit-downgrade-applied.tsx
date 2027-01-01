import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';
import {
    countUnits,
    joinUnitNames,
    resolveSharedNoun,
    type UnitNoticeNoun
} from './unit-notice-words.js';

/** One listing of {@link UnitDowngradeApplied}, by the names of its units. */
export interface UnitDowngradeAppliedListing {
    readonly name: string;
    readonly noun: UnitNoticeNoun;
    /** Units that were on the listing and stay. */
    readonly stayed: readonly string[];
    readonly returned: readonly string[];
    /** Units that hold a place, but nobody sees until they are back in service. */
    readonly outOfService: readonly string[];
    /** A unit was stored or came back, in service or not. */
    readonly hasChanged: boolean;
    readonly stored: readonly string[];
}

/** The listings under one cap of units. */
export interface UnitDowngradeAppliedFamily {
    /** How many units fit; `null` without a cap. */
    readonly limit: number | null;
    /** Who kept the places; `null` when nothing was stored. */
    readonly keptBy: 'CHOSEN' | 'CHOSEN_THEN_OLDEST' | 'OLDEST' | null;
    readonly listings: readonly UnitDowngradeAppliedListing[];
}

/** Props of {@link UnitDowngradeApplied}. */
export interface UnitDowngradeAppliedProps {
    readonly families: readonly UnitDowngradeAppliedFamily[];
    readonly subscriptionUrl: string;
}

const KEPT_BY_COPY = {
    CHOSEN: 'Respetamos lo que elegiste.',
    CHOSEN_THEN_OLDEST:
        'Respetamos lo que elegiste y completamos el cupo por antigüedad: quedó lo que publicaste primero.',
    OLDEST: 'El cupo se completó por antigüedad: quedó lo que publicaste primero.'
} as const;

function capLine({ limit, listings }: UnitDowngradeAppliedFamily): string {
    const noun = resolveSharedNoun({ nouns: listings.map((listing) => listing.noun) });
    if (limit === null) return `Con tu plan podés tener a la vista todas tus unidades.`;
    if (limit === 0) return `Tu plan no permite tener ${noun.plural} a la vista.`;
    return `Con tu plan podés tener a la vista hasta ${countUnits({ count: limit, noun })}.`;
}

function total(
    families: readonly UnitDowngradeAppliedFamily[],
    list: 'stored' | 'returned'
): string | null {
    const listings = families
        .flatMap((family) => family.listings)
        .filter((listing) => listing[list].length > 0);
    if (listings.length === 0) return null;
    return countUnits({
        count: listings.reduce((sum, listing) => sum + listing[list].length, 0),
        noun: resolveSharedNoun({ nouns: listings.map(({ noun }) => noun) })
    });
}

/**
 * Subject of {@link UnitDowngradeApplied}: what was stored, or what came back when nothing was.
 *
 * @param input.families - The same families the mail shows
 */
export function buildUnitDowngradeAppliedSubject(input: {
    readonly families: readonly UnitDowngradeAppliedFamily[];
}): string {
    const stored = total(input.families, 'stored');
    if (stored) return `Guardamos ${stored} por el cupo de tu plan`;
    const returned = total(input.families, 'returned');
    // Only units out of service came back: nobody sees them yet.
    return returned ? `Vuelve a verse en tu ficha: ${returned}` : 'Cambió el cupo de tu plan';
}

function NameLine({
    one,
    many,
    names,
    noun
}: {
    readonly one: string;
    readonly many: string;
    readonly names: readonly string[];
    readonly noun: UnitNoticeNoun;
}) {
    if (names.length === 0) return null;
    return (
        <Text>
            <strong>
                {names.length === 1 ? one : many} {countUnits({ count: names.length, noun })}:
            </strong>{' '}
            {joinUnitNames({ names })}.
        </Text>
    );
}

/**
 * `verticals.unit-downgrade-applied` (HOS-55): which units stay on each listing, which ones were
 * stored and which ones came back after the cap of the plan changed.
 */
export function UnitDowngradeApplied({ families, subscriptionUrl }: UnitDowngradeAppliedProps) {
    const subject = buildUnitDowngradeAppliedSubject({ families });
    return (
        <EmailLayout previewText={subject}>
            <Heading>{subject}</Heading>
            {families.map((family) => (
                <div key={family.listings.map(({ name }) => name).join('|')}>
                    <Text>{capLine(family)}</Text>
                    {family.keptBy &&
                    family.listings.some(
                        ({ stayed, returned, outOfService }) =>
                            stayed.length + returned.length + outOfService.length > 0
                    ) ? (
                        <Text>{KEPT_BY_COPY[family.keptBy]}</Text>
                    ) : null}
                    {family.listings.map(
                        ({ name, noun, stayed, returned, outOfService, stored }, index) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: two listings may share a name and the list never changes.
                            <div key={`${name}-${index}`}>
                                <Text>
                                    <strong>{name}</strong>
                                </Text>
                                <NameLine
                                    one="Sigue en tu ficha"
                                    many="Siguen en tu ficha"
                                    names={stayed}
                                    noun={noun}
                                />
                                <NameLine
                                    one="Vuelve a tu ficha"
                                    many="Vuelven a tu ficha"
                                    names={returned}
                                    noun={noun}
                                />
                                <NameLine
                                    one="Conserva su lugar pero no se ve, por estar fuera de servicio,"
                                    many="Conservan su lugar pero no se ven, por estar fuera de servicio,"
                                    names={outOfService}
                                    noun={noun}
                                />
                                {outOfService.length > 0 &&
                                stayed.length + returned.length === 0 ? (
                                    <Text>
                                        La ficha no se ve mientras no tenga algo en servicio para
                                        mostrar.
                                    </Text>
                                ) : null}
                                <NameLine
                                    one="Se guardó"
                                    many="Se guardaron"
                                    names={stored}
                                    noun={noun}
                                />
                            </div>
                        )
                    )}
                </div>
            ))}
            {total(families, 'stored') ? (
                <Text>
                    Lo que se guardó no se ve, pero conserva fotos y calendario. Vuelve si subís de
                    plan.
                </Text>
            ) : null}
            <Button href={subscriptionUrl}>Ver mi suscripción</Button>
        </EmailLayout>
    );
}
