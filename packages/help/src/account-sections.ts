/** Account kit sections with a help article, their route and owning component. */
const ACCOUNT_SECTIONS: Readonly<Record<string, { readonly page: string; readonly file: string }>> =
    {
        'suscripcion.plan-acordado': {
            page: 'mi-cuenta/suscripcion',
            file: 'apps/web/src/components/account/agreements/AgreedPlanCard.client.tsx'
        }
    };

/** Resolve only explicitly registered account sections; unknown anchors remain invalid. */
export function helpAccountSection({ target }: { readonly target: string }) {
    return Object.hasOwn(ACCOUNT_SECTIONS, target) ? ACCOUNT_SECTIONS[target] : undefined;
}
