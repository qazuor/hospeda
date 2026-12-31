import { CopyIcon } from '@repo/icons';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';

/** Props for {@link CopyValueButton}. */
interface CopyValueButtonProps {
    /** The exact text to copy. */
    readonly value: string;
    /** Accessible name; it must say what is copied. */
    readonly label: string;
    /** Toast shown after copying. */
    readonly copiedMessage: string;
    /** Toast shown when the browser refuses the clipboard. */
    readonly failedMessage: string;
}

/**
 * A small icon button that copies one value and says how it went.
 *
 * The click stops here, so it never triggers a clickable row. Render it beside a link, never
 * inside one.
 */
export function CopyValueButton({
    value,
    label,
    copiedMessage,
    failedMessage
}: CopyValueButtonProps) {
    const { addToast } = useToast();

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(value);
            addToast({ message: copiedMessage, variant: 'success' });
        } catch {
            addToast({ message: failedMessage, variant: 'error' });
        }
    };

    return (
        <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-8 shrink-0 p-0"
            aria-label={label}
            title={label}
            onClick={(event) => {
                event.stopPropagation();
                void handleCopy();
            }}
        >
            <CopyIcon
                className="h-3.5 w-3.5"
                aria-hidden="true"
            />
        </Button>
    );
}
