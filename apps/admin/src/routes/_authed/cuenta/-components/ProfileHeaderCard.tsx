import { ShieldIcon } from '@repo/icons';
import { getMediaUrl } from '@repo/media';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';

/** Who is signed in: avatar, name, email and the roles of the account. */
export function ProfileHeaderCard({
    avatarUrl,
    displayName,
    initials,
    email,
    emailVerified,
    roles
}: {
    readonly avatarUrl?: string | null;
    readonly displayName: string;
    readonly initials: string;
    readonly email?: string;
    readonly emailVerified: boolean;
    readonly roles: readonly string[];
}) {
    const { t } = useTranslations();
    return (
        <Card>
            <CardContent className="pt-6">
                <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
                    <Avatar className="h-20 w-20 flex-shrink-0">
                        {avatarUrl ? (
                            <AvatarImage
                                src={getMediaUrl(avatarUrl, { preset: 'avatar' })}
                                alt={displayName}
                                loading="lazy"
                                decoding="async"
                            />
                        ) : null}
                        <AvatarFallback className="bg-primary font-bold text-3xl text-primary-foreground">
                            {initials}
                        </AvatarFallback>
                    </Avatar>

                    <div className="flex-1 space-y-3 text-center sm:text-left">
                        <div>
                            <h2 className="mb-1 font-bold text-2xl">{displayName}</h2>
                            {email && <p className="text-muted-foreground text-sm">{email}</p>}
                        </div>
                        <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
                            {/* HOS-296: render every held role as its own badge, not one "primary" role */}
                            {roles.map((r) => (
                                <Badge
                                    key={r}
                                    variant="secondary"
                                    className="gap-1"
                                >
                                    <ShieldIcon className="h-3 w-3" />
                                    {r}
                                </Badge>
                            ))}
                            {emailVerified ? (
                                <Badge
                                    variant="outline"
                                    className="gap-1 border-success/40 text-success"
                                >
                                    {t('admin-pages.profile.emailVerified')}
                                </Badge>
                            ) : (
                                <Badge
                                    variant="outline"
                                    className="gap-1 border-warning/40 text-warning"
                                >
                                    {t('admin-pages.profile.emailNotVerified')}
                                </Badge>
                            )}
                        </div>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
}
