import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { FieldConfig } from '@/components/entity-form/types/field-config.types';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { entityRefTitle } from '@/components/entity-ref/entity-ref-text';
import { OwnerSelect } from '@/components/selects/OwnerSelect';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';
import { EntitySelectField } from '../EntitySelectField';
import { createOptionsSelectUtils } from './utils/create-select-utils';

const sources = {
    accommodation: createOptionsSelectUtils({
        optionsEndpoint: '/api/v1/admin/accommodations/options',
        baseEndpoint: '/api/v1/admin/accommodations',
        entityName: 'accommodations'
    }),
    event: createOptionsSelectUtils({
        optionsEndpoint: '/api/v1/admin/events/options',
        baseEndpoint: '/api/v1/admin/events',
        entityName: 'events'
    }),
    post: createOptionsSelectUtils({
        optionsEndpoint: '/api/v1/admin/posts/options',
        baseEndpoint: '/api/v1/admin/posts',
        entityName: 'posts'
    }),
    venue: createOptionsSelectUtils({
        optionsEndpoint: '/api/v1/admin/venues/options',
        baseEndpoint: '/api/v1/admin/venues',
        entityName: 'venues'
    }),
    experience: createOptionsSelectUtils({
        optionsEndpoint: '/api/v1/admin/experiences/options',
        baseEndpoint: '/api/v1/admin/experiences',
        entityName: 'experiences'
    }),
    hostTrade: createOptionsSelectUtils({
        optionsEndpoint: '/api/v1/admin/host-trades/options',
        baseEndpoint: '/api/v1/admin/host-trades',
        entityName: 'host trades'
    })
};

type Props = {
    readonly kind: keyof typeof sources | 'user';
    readonly config: FieldConfig;
    readonly value?: string;
    readonly onChange: (value: string | undefined) => void;
    readonly error?: string;
};

function ListingPicker({
    kind,
    config,
    value,
    onChange,
    error
}: Omit<Props, 'kind'> & { readonly kind: keyof typeof sources }) {
    const { t } = useTranslations();
    const source = sources[kind];
    const selected = value ? { type: kind, id: value } : undefined;
    const { refFor, loadError } = useEntityRefs({ refs: selected ? [selected] : [] });
    const current = selected ? refFor(selected) : undefined;

    return (
        <>
            <EntitySelectField
                config={{
                    ...config,
                    type: FieldTypeEnum.ENTITY_SELECT,
                    typeConfig: {
                        searchFn: source.search,
                        loadAllFn: source.loadAll,
                        searchable: true,
                        clearable: true,
                        searchMode: 'server',
                        minSearchLength: 2,
                        showAllWhenEmpty: true
                    }
                }}
                sourceKey={kind}
                value={value}
                onChange={(next) => onChange(typeof next === 'string' ? next : undefined)}
                hasError={Boolean(error)}
                errorMessage={error}
                resolvedSelectionLabel={
                    current?.status === 'ok' && typeof current.name === 'string'
                        ? current.name
                        : undefined
                }
            />
            {loadError ? (
                <EntityRef loadError={loadError} />
            ) : current && (current.status !== 'ok' || current.name === null) ? (
                <span className="text-muted-foreground text-sm">
                    {entityRefTitle({ entity: current, t })}
                </span>
            ) : null}
        </>
    );
}

/** Search notes, listings, providers or people without asking the operator for IDs. */
export function NamedEntitySelectField({ kind, config, value, onChange, error }: Props) {
    if (kind === 'user')
        return (
            <OwnerSelect
                searchField={config}
                value={value}
                onValueChange={(next) => onChange(next || undefined)}
                error={error}
            />
        );
    return (
        <ListingPicker
            kind={kind}
            config={config}
            value={value}
            onChange={onChange}
            error={error}
        />
    );
}
