/**
 * CommandPalette Component (HOS-4208, AC-F6-4.1 and AC-F6-4.2)
 *
 * The search palette of the panel: opens with Ctrl+K / Cmd+K, the topbar
 * button or the phone bar (F6.12, through {@link commandPaletteStore}), and
 * finds any screen or create-action by its current name, its section name or
 * one of its old names (`aliases`), accent- and case-insensitively. Screens
 * and actions come from {@link buildNavigationIndex} over the validated menu
 * definition — a screen or action the user has no permission for is not
 * listed, and the route it navigates to keeps enforcing the permission.
 *
 * People and listings come from independent, permission-gated list queries.
 */

import { SearchIcon } from '@repo/icons';
import type { PermissionEnum } from '@repo/schemas';
import { useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList
} from '@/components/ui/command';
import { validatedConfig } from '@/config/ia/validate';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import {
    buildNavigationIndex,
    matchesQuery,
    type NavigationIndexEntry,
    normalizeSearchText
} from './build-navigation-index';
import { commandPaletteStore, useCommandPaletteOpen } from './command-palette-store';
import { EntityResults } from './EntityResults';
import { useEntitySearch } from './useEntitySearch';

/** Whether the platform names the shortcut with the Mac symbol. */
function isApplePlatform(): boolean {
    if (typeof navigator === 'undefined') return false;
    return /Mac|iPhone|iPad/i.test(navigator.userAgent);
}

/** Navigates to an entry and closes the palette. */
function useEntryRunner(): (entry: NavigationIndexEntry) => void {
    const router = useRouter();
    return useCallback(
        (entry: NavigationIndexEntry) => {
            commandPaletteStore.close();
            void router.navigate({ to: entry.route });
        },
        [router]
    );
}

/** The command palette: trigger button plus dialog, sharing one open state. */
export function CommandPalette() {
    const open = useCommandPaletteOpen();
    const { t } = useTranslations();
    const runEntry = useEntryRunner();
    const userPermissions = useUserPermissions() as readonly PermissionEnum[];
    const [query, setQuery] = useState('');
    const [applePlatform] = useState(isApplePlatform);
    const entities = useEntitySearch({ text: query, open, permissions: userPermissions });
    const hasEntityActivity = Object.values(entities).some(
        ({ failed, loading }) => failed || loading
    );

    const index = useMemo(
        () => buildNavigationIndex({ config: validatedConfig, userPermissions }),
        [userPermissions]
    );

    const results = useMemo(() => {
        const normalized = normalizeSearchText(query);
        return {
            screens: index.screens.filter((entry) => matchesQuery(entry, normalized)),
            actions: index.actions.filter((entry) => matchesQuery(entry, normalized))
        };
    }, [index, query]);

    const handleKeyDown = useCallback((event: KeyboardEvent) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            commandPaletteStore.toggle();
        }
    }, []);

    useEffect(() => {
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [handleKeyDown]);

    // Closing the palette forgets the search text (review M4): reopening
    // starts from a clean box, whichever door closed it.
    useEffect(() => {
        if (!open) setQuery('');
    }, [open]);

    const handleOpenChange = useCallback((nextOpen: boolean) => {
        if (nextOpen) {
            commandPaletteStore.open();
        } else {
            commandPaletteStore.close();
        }
    }, []);

    const renderEntry = (entry: NavigationIndexEntry): React.JSX.Element => (
        <CommandItem
            key={`${entry.kind}:${entry.id}`}
            value={`${entry.kind}:${entry.id}`}
            onSelect={() => {
                runEntry(entry);
            }}
        >
            <span className="flex flex-col">
                <span>{entry.label}</span>
                {entry.section.length > 0 && entry.section !== entry.label ? (
                    <span className="text-muted-foreground text-xs">{entry.section}</span>
                ) : null}
            </span>
        </CommandItem>
    );

    return (
        <>
            {/* Search trigger button: icon only below `lg`, text plus shortcut above. */}
            <button
                type="button"
                aria-label={t('admin-nav.search.open')}
                onClick={() => commandPaletteStore.open()}
                className="flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-muted-foreground text-sm transition-colors hover:bg-accent"
            >
                <SearchIcon className="h-4 w-4" />
                <span className="hidden lg:inline">{t('admin-nav.topbar.search')}</span>
                <kbd className="pointer-events-none ml-2 hidden select-none items-center gap-1 rounded border bg-muted px-1.5 font-medium font-mono text-[10px] text-muted-foreground opacity-100 lg:flex">
                    {applePlatform
                        ? t('admin-nav.search.shortcutMac')
                        : t('admin-nav.search.shortcutOther')}
                </kbd>
            </button>

            {/* Command dialog */}
            <CommandDialog
                open={open}
                onOpenChange={handleOpenChange}
                title={t('admin-nav.search.open')}
                description={t('admin-nav.search.placeholder')}
                commandProps={{ shouldFilter: false }}
            >
                <CommandInput
                    value={query}
                    onValueChange={setQuery}
                    placeholder={t('admin-nav.search.placeholder')}
                />
                <CommandList>
                    {hasEntityActivity ? null : (
                        <CommandEmpty>
                            {t('admin-nav.search.noResults', { text: query })}
                        </CommandEmpty>
                    )}
                    {results.screens.length > 0 ? (
                        <CommandGroup heading={t('admin-nav.search.screens')}>
                            {results.screens.map(renderEntry)}
                        </CommandGroup>
                    ) : null}
                    {results.actions.length > 0 ? (
                        <CommandGroup heading={t('admin-nav.search.actions')}>
                            {results.actions.map(renderEntry)}
                        </CommandGroup>
                    ) : null}
                    <EntityResults
                        results={entities}
                        onSelect={commandPaletteStore.close}
                    />
                </CommandList>
            </CommandDialog>
        </>
    );
}
