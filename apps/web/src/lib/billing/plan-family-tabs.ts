/**
 * @file billing/plan-family-tabs.ts
 * @description Turns the plan groups of the pricing page into tabs (HOS-55), WAI-ARIA tabs
 * pattern with automatic activation.
 *
 * The server renders every group one below the other and a hidden tab list, so without JavaScript
 * all of them are readable. One tab rules every panel of its family: its cards and, further down,
 * its comparison table.
 */

import { nextTabIndex, revealTab } from '@/lib/ui/tablist';

/** Marks a panel whose tabs are live, so CSS can drop the heading the tab already says. */
export const PLAN_FAMILY_ENHANCED_ATTRIBUTE = 'data-plan-family-enhanced';

/**
 * Bring the pricing page's plan tabs to life. Does nothing on a page without them, and nothing
 * the second time it runs over the same markup.
 *
 * @param params.root - Where the tab list and its panels are; defaults to `document`.
 */
export function initPlanFamilyTabs({ root = document }: { readonly root?: ParentNode } = {}): void {
    const tablist = root.querySelector<HTMLElement>('[data-plan-family-tabs]');
    if (tablist === null || !tablist.hidden) return;
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const panels = [...root.querySelectorAll<HTMLElement>('[data-plan-family-panel]')];
    const panelsOf = (tab: HTMLButtonElement): readonly HTMLElement[] =>
        panels.filter((panel) => panel.dataset.planFamilyPanel === tab.dataset.planFamily);
    const first = tabs[0];
    if (first === undefined || panels.length === 0) return;

    const select = (target: HTMLButtonElement): void => {
        for (const tab of tabs) {
            const selected = tab === target;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            for (const panel of panelsOf(tab)) panel.hidden = !selected;
        }
        revealTab({ tablist, tab: target });
    };

    for (const tab of tabs) {
        const own = panelsOf(tab);
        tab.setAttribute('aria-controls', own.map((panel) => panel.id).join(' '));
        for (const panel of own) {
            panel.setAttribute('role', 'tabpanel');
            panel.setAttribute('aria-labelledby', tab.id);
            panel.setAttribute(PLAN_FAMILY_ENHANCED_ATTRIBUTE, '');
        }
        tab.addEventListener('click', () => select(tab));
    }
    tablist.addEventListener('keydown', (event) => {
        const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
        const next = nextTabIndex({ key: event.key, current, count: tabs.length });
        const target = next === undefined ? undefined : tabs[next];
        if (target === undefined) return;
        event.preventDefault();
        select(target);
        target.focus({ preventScroll: true });
    });

    tablist.hidden = false;
    select(first);
}
