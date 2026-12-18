import { parseCityPathToAddress } from './address-from-city';
import { publicAssetUrl } from './jsonld-output';

type PostalFields = Readonly<
    Partial<
        Record<
            'streetAddress' | 'addressLocality' | 'addressRegion' | 'postalCode' | 'addressCountry',
            string
        >
    >
>;

/** Public venue address and the projected city used when that address is absent. */
export interface EventJsonLdLocation {
    readonly name?: string;
    readonly address?: PostalFields;
    readonly cityDestination?: { readonly name: string; readonly path: string };
}

function postalAddress({ fields }: { readonly fields?: PostalFields }) {
    const parts = Object.entries(fields ?? {}).flatMap(([key, value]) => {
        const text = value?.trim();
        return text ? [[key, text] as const] : [];
    });
    return parts.length ? { '@type': 'PostalAddress', ...Object.fromEntries(parts) } : undefined;
}

/** Build the Event's Place and image fields without placeholders or empty addresses. */
export function buildEventJsonLdDetails({
    siteUrl,
    location,
    coverImage,
    gallery = []
}: {
    readonly siteUrl: string;
    readonly location: EventJsonLdLocation;
    readonly coverImage?: string;
    readonly gallery?: ReadonlyArray<{ readonly url: string }>;
}) {
    const cityName = location.cityDestination?.name.trim();
    const path = location.cityDestination?.path ?? '';
    const segments = path.split('/').filter(Boolean);
    const cityPath = segments[0] === 'argentina' && segments.length >= 4 ? path : '';
    const address =
        postalAddress({ fields: location.address }) ??
        (cityName
            ? postalAddress({ fields: parseCityPathToAddress({ cityName, cityPath }) })
            : undefined);
    const name = location.name?.trim() || cityName;

    const images = Array.from(
        new Set(
            [coverImage, ...gallery.map(({ url }) => url)].flatMap((value) => {
                const source = value?.trim();
                const url = source ? publicAssetUrl({ value: source, siteUrl }) : undefined;
                return url ? [url] : [];
            })
        )
    );
    const image = images.length > 1 ? images : images[0];

    return {
        location: { '@type': 'Place', ...(name && { name }), ...(address && { address }) },
        ...(image && { image })
    };
}
