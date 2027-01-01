import { Link, type LinkProps } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';

interface HeaderLink {
    readonly to: LinkProps['to'];
    readonly label: string;
}

/** Header of a list with its own settings page: create first, settings second. */
export function ListHeaderActions({
    create,
    settings
}: {
    readonly create: HeaderLink;
    readonly settings: HeaderLink;
}) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button asChild>
                <Link to={create.to}>{create.label}</Link>
            </Button>
            <Button
                asChild
                variant="outline"
            >
                <Link to={settings.to}>{settings.label}</Link>
            </Button>
        </div>
    );
}
