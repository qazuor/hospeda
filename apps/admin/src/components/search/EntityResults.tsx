import { useRouter } from '@tanstack/react-router';
import { CommandGroup, CommandItem } from '@/components/ui/command';
import { useTranslations } from '@/hooks/use-translations';
import type { useEntitySearch } from './useEntitySearch';

const groups = [
    { kind: 'users', to: '/clientes/usuarios/$id' },
    { kind: 'accommodations', to: '/catalogo/alojamientos/$id' },
    { kind: 'venues', to: '/catalogo/comer-y-salir/$id' },
    { kind: 'experiences', to: '/catalogo/experiencias/$id' }
] as const;

/** Displays typed entity groups with independent inline failures and keyboard selection. */
export function EntityResults({
    results,
    onSelect
}: {
    readonly results: ReturnType<typeof useEntitySearch>;
    readonly onSelect: () => void;
}) {
    const { t } = useTranslations();
    const router = useRouter();
    return groups.map(({ kind, to }) => {
        const { items, loading, failed } = results[kind];
        if (!items.length && !failed && !loading) return null;
        return (
            <CommandGroup
                key={kind}
                heading={t(`admin-nav.search.entities.${kind}.label`)}
            >
                {failed ? (
                    <p
                        role="status"
                        className="px-2 py-1 text-muted-foreground text-sm"
                    >
                        {t(`admin-nav.search.entities.${kind}.failed`)}
                    </p>
                ) : null}
                {loading && !items.length ? (
                    <p
                        role="status"
                        className="px-2 py-1 text-muted-foreground text-sm"
                    >
                        {t('ui.loading.text')}
                    </p>
                ) : null}
                {items.map(({ id, label }) => (
                    <CommandItem
                        key={id}
                        value={`${kind}:${id}`}
                        onSelect={() => {
                            onSelect();
                            void router.navigate({ to, params: { id } });
                        }}
                    >
                        {label}
                    </CommandItem>
                ))}
            </CommandGroup>
        );
    });
}
