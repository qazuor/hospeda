import type { PermissionEnum } from '@repo/schemas';
import type { ReactNode } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';

/** Display options for a custom screen; access is enforced by the route before loading. */
interface ScreenShellProps {
    readonly title: string;
    readonly description?: string;
    readonly permissions: { readonly required: PermissionEnum; readonly granted: boolean };
    readonly actions?: ReactNode;
    readonly children: ReactNode;
}

/** Hosts a custom screen without imposing a table or dashboard layout. */
export function ScreenShell({
    title,
    description,
    permissions,
    actions,
    children
}: ScreenShellProps) {
    if (!permissions.granted) return null;
    return (
        <SidebarPageLayout>
            <div className="space-y-6">
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h1 className="font-bold text-2xl">{title}</h1>
                        {description && <p className="text-muted-foreground">{description}</p>}
                    </div>
                    {actions}
                </header>
                {children}
            </div>
        </SidebarPageLayout>
    );
}
