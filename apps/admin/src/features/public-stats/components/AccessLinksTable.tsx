import type es from '@repo/i18n/locales/es/admin-pages.json';
import type { PublicStatsAccessLink } from '@repo/schemas';
import { Button } from '@/components/ui/button';

type Copy = (typeof es)['publicStats']['links'];

function formatDate({ value, locale }: { readonly value: string | null; readonly locale: string }) {
    if (value === null) return null;
    return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        hourCycle: 'h23'
    }).format(new Date(value));
}

/** Table of the issued access links, with the revoke action of the active ones. */
export function AccessLinksTable({
    links,
    copy,
    locale,
    onRevoke
}: {
    readonly links: readonly PublicStatsAccessLink[];
    readonly copy: Copy;
    readonly locale: string;
    readonly onRevoke: (link: PublicStatsAccessLink) => void;
}) {
    const statusLabel = {
        active: copy.statusActive,
        expired: copy.statusExpired,
        revoked: copy.statusRevoked
    } as const;
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
                <thead>
                    <tr className="border-b">
                        <th className="p-2">{copy.colLabel}</th>
                        <th className="p-2">{copy.colHint}</th>
                        <th className="p-2">{copy.colCreator}</th>
                        <th className="p-2">{copy.colStatus}</th>
                        <th className="p-2">{copy.colExpires}</th>
                        <th className="p-2">{copy.colFirstOpen}</th>
                        <th className="p-2">{copy.colLastOpen}</th>
                        <th className="p-2">{copy.colOpens}</th>
                        <th className="p-2">{copy.colActions}</th>
                    </tr>
                </thead>
                <tbody>
                    {links.map((link) => (
                        <tr
                            key={link.id}
                            className="border-b"
                            data-testid={`link-${link.id}`}
                        >
                            <td className="p-2">{link.label}</td>
                            <td className="p-2 font-mono">…{link.tokenHint}</td>
                            <td className="p-2">{link.createdByName ?? '—'}</td>
                            <td
                                className="p-2"
                                data-testid={`status-${link.id}`}
                            >
                                {statusLabel[link.status]}
                            </td>
                            <td className="p-2">{formatDate({ value: link.expiresAt, locale })}</td>
                            <td className="p-2">
                                {formatDate({ value: link.firstOpenedAt, locale }) ?? copy.never}
                            </td>
                            <td className="p-2">
                                {formatDate({ value: link.lastOpenedAt, locale }) ?? copy.never}
                            </td>
                            <td className="p-2">{link.openCount}</td>
                            <td className="p-2">
                                {link.status === 'active' && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => onRevoke(link)}
                                    >
                                        {copy.revoke}
                                    </Button>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
