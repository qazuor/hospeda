import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Props of {@link ListingRestitution}. */
export interface ListingRestitutionProps {
    readonly restoredNames: readonly string[];
    readonly notRestoredNames: readonly string[];
    readonly accountUrl: string;
    /** Which kinds of listing the notice names: units come back in another order (HOS-55). */
    readonly kinds?: 'COMMON' | 'UNITS' | 'BOTH';
}

/**
 * `verticals.listing-restitution` (PB3/PB7; V/19 §4 row 19): which listings
 * came back, which did not, the criterion, and that the ones that did not
 * fit stay and are not deleted. Same wording as `listing.notices.restitution.*`
 * (`@repo/i18n`, V6.3).
 */
export function ListingRestitution({
    restoredNames,
    notRestoredNames,
    accountUrl,
    kinds = 'COMMON'
}: ListingRestitutionProps) {
    return (
        <EmailLayout previewText="Tus fichas volvieron a publicarse">
            <Heading>Tus fichas volvieron a publicarse</Heading>
            {restoredNames.length > 0 ? (
                <Text>Volvieron estas fichas: {restoredNames.join(', ')}.</Text>
            ) : null}
            {notRestoredNames.length > 0 ? (
                <Text>Estas fichas no entraron: {notRestoredNames.join(', ')}.</Text>
            ) : null}
            {kinds === 'COMMON' ? (
                <Text>
                    Vuelven primero las fichas que publicaste más recientemente, hasta llenar el
                    cupo.
                </Text>
            ) : null}
            {kinds === 'BOTH' ? (
                <Text>
                    Entre las fichas de un solo alojamiento, vuelven primero las que publicaste más
                    recientemente, hasta llenar el cupo.
                </Text>
            ) : null}
            {kinds === 'COMMON' ? null : (
                <Text>
                    En los complejos y hoteles, el cupo cuenta unidades: primero van las que
                    elegiste, después las que no estaban guardadas y, entre ellas, las que
                    publicaste hace más tiempo.
                </Text>
            )}
            {notRestoredNames.length > 0 ? (
                <Text>Las fichas que no entraron siguen ahí: no se borra ninguna.</Text>
            ) : null}
            <Button href={accountUrl}>Ir a Mi Cuenta</Button>
        </EmailLayout>
    );
}
