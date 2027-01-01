import type { TranslationKey } from '@repo/i18n';
import { MenuIcon, SearchIcon } from '@repo/icons';
import { Link } from '@tanstack/react-router';
import { commandPaletteStore } from '@/components/search/command-palette-store';
import { validatedConfig } from '@/config/ia/validate';
import { useSidebarContext } from '@/contexts/sidebar-context';
import { usePendingWork } from '@/features/pending-work/hooks/usePendingWork';
import { useCurrentRoleConfig } from '@/hooks/use-current-role-config';
import { useCurrentSection } from '@/hooks/use-current-section';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { hasSidebarAccessibleItem, resolveSectionLanding } from '@/lib/nav/permission-visibility';
import { resolveNavIcon } from '@/lib/nav-icon-map';
import { cn } from '@/lib/utils';

const targetClass =
    'flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-center font-medium text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

function PendingCount() {
    const { t } = useTranslations();
    // This observes the existing bell query key and cached snapshot.
    const { data, isError } = usePendingWork();
    const incomplete = Boolean(data?.unreadableCount);
    if (!isError && (!data || (!data.knownTotal && !incomplete))) return null;
    const label = isError
        ? t('admin-pages.pendingWork.bellUnavailable' as TranslationKey)
        : t(
              (incomplete
                  ? 'admin-pages.pendingWork.bellIncomplete'
                  : 'admin-pages.pendingWork.bellTotal') as TranslationKey,
              { count: data?.knownTotal ?? 0 }
          );
    return (
        <span className="absolute bottom-1/2 left-full rounded-full bg-primary px-1 text-primary-foreground text-xs">
            <span className="sr-only">{label}</span>
            <span aria-hidden="true">
                {isError ? '!' : `${data?.knownTotal}${incomplete ? '+' : ''}`}
            </span>
        </span>
    );
}

/** Three permission-aware shortcuts plus search and the full mobile menu. */
export function BottomNav() {
    const { t } = useTranslations();
    const { openMobile, closeMobile, isMobileOpen } = useSidebarContext();
    const roleConfig = useCurrentRoleConfig();
    const activeSection = useCurrentSection();
    const userPermissions = useUserPermissions();
    const bottomNav = roleConfig?.mobile?.bottomNav;
    if (!bottomNav) return null;

    return (
        <nav
            className="fixed inset-x-0 bottom-0 z-50 flex border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
            aria-label={t('admin-nav.mobile.navigation' as TranslationKey)}
            data-tour="bottom-nav"
        >
            {bottomNav.map((id) => {
                const section = validatedConfig.sections[id];
                if (!section) return null;
                const items = section.sidebar
                    ? (validatedConfig.sidebars[section.sidebar]?.items ?? [])
                    : [];
                if (section.sidebar && !hasSidebarAccessibleItem({ items, userPermissions }))
                    return null;
                const href = resolveSectionLanding({ section, items, userPermissions });
                const active = activeSection?.id === id;
                const Icon = section.icon ? resolveNavIcon({ iconName: section.icon }) : undefined;
                // The mobile shorthand omits the second half of the combined section name.
                const label = id === 'clientes' ? section.label.split(' y ')[0] : section.label;
                return (
                    <Link
                        key={id}
                        to={href}
                        data-section-id={id}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                            targetClass,
                            active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        <span className="relative">
                            {Icon && (
                                <Icon
                                    size="sm"
                                    weight={active ? 'fill' : 'regular'}
                                    aria-hidden="true"
                                />
                            )}
                            {id === 'pendientes' && <PendingCount />}
                        </span>
                        <span>{label}</span>
                    </Link>
                );
            })}
            {(roleConfig.topbar?.showSearch ?? true) && (
                <button
                    type="button"
                    className={targetClass}
                    onClick={() => {
                        closeMobile();
                        commandPaletteStore.open();
                    }}
                >
                    <SearchIcon
                        size="sm"
                        aria-hidden="true"
                    />
                    {t('admin-nav.mobile.search' as TranslationKey)}
                </button>
            )}
            <button
                type="button"
                className={targetClass}
                aria-expanded={isMobileOpen}
                onClick={isMobileOpen ? closeMobile : openMobile}
            >
                <MenuIcon
                    size="sm"
                    aria-hidden="true"
                />
                {t('admin-nav.mobile.menu' as TranslationKey)}
            </button>
        </nav>
    );
}
