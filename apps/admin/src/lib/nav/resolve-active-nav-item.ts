import type { AdminIAConfig } from '@/config/ia/schema';

type NavConfig = Pick<AdminIAConfig, 'sections' | 'sidebars'>;
type Match = Readonly<{ sectionId: string; itemId: string }>;

const segments = (path: string) =>
    path
        .replace(/^\/|\/+$/g, '')
        .split('/')
        .filter(Boolean);

function compare(left: readonly number[], right: readonly number[]) {
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
        const difference = (left[index] ?? 0) - (right[index] ?? 0);
        if (difference !== 0) return difference;
    }
    return 0;
}

/** Finds the most specific sidebar entry across sections, including explicit path aliases. */
export function resolveActiveNavItem({
    pathname,
    config
}: Readonly<{
    pathname: string;
    config: NavConfig;
}>): Match | null {
    const path = segments(pathname);
    let best: { score: readonly number[]; match: Match } | undefined;

    for (const section of Object.values(config.sections)) {
        if (!section.sidebar) continue;
        const sidebar = config.sidebars[section.sidebar];
        if (!sidebar) continue;
        const links = sidebar.items.flatMap((item) =>
            item.type === 'group' ? item.items : [item]
        );
        for (const item of links) {
            if (item.type !== 'link') continue;
            for (const pattern of [item.route, ...(item.matches ?? [])]) {
                const parts = segments(pattern);
                const full = path.length === parts.length;
                if (parts.length > path.length || (item.exact && !full)) continue;
                if (!parts.every((part, index) => part.startsWith('$') || part === path[index]))
                    continue;

                // Exact destinations win over aliases; static segments outrank parameters.
                const canonical =
                    full && pattern === item.route && parts.every((part) => !part.startsWith('$'));
                const score = [
                    Number(canonical),
                    ...parts.map((part) => (part.startsWith('$') ? 1 : 2)),
                    Number(full)
                ];
                if (!best || compare(score, best.score) > 0) {
                    best = { score, match: { sectionId: section.id, itemId: item.id } };
                }
            }
        }
    }
    return best?.match ?? null;
}
