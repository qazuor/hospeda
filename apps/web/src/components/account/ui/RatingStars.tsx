/**
 * RatingStars — a read-only star rating (HOS-2502, spec §6.1).
 *
 * Replaces the three star styles the account pages grew (a glyph in a badge,
 * a row of emoji, an inline SVG). The whole control is ONE image named by
 * `label` («Calificación: 4,5 de 5»): the individual stars and the optional
 * number are decorative, so a screen reader hears the rating once.
 *
 * The ONE star row of the site (public pages render it server-side, with no
 * client directive). Values are rounded to the nearest half star, so every
 * surface draws the same stars for the same score.
 *
 * Pure presentation: the label arrives translated.
 *
 * @module components/account/ui/RatingStars
 */
import { StarIcon } from '@repo/icons';
import type { SupportedLocale } from '@/lib/i18n';
import { formatRating, roundToHalfStar } from '@/lib/rating-format';
import { cx } from './cx';
import { type HelpAnchor, helpAttr } from './help-anchor';
import styles from './RatingStars.module.css';

/** Props of {@link RatingStars}. */
export interface RatingStarsProps {
    /** The rating, 0 to `max`. Values outside the range are clamped. */
    readonly value: number;
    /** Number of stars. @default 5 */
    readonly max?: number;
    /** REQUIRED translated accessible name that says the rating in words. */
    readonly label: string;
    /** Shows the numeric value after the stars. @default false */
    readonly showValue?: boolean;
    /** Text for the number. Defaults to the value formatted with `locale`. */
    readonly valueText?: string;
    /** Page locale, used to format the number. @default 'es' */
    readonly locale?: SupportedLocale;
    /** Star size in px. @default 16 */
    readonly size?: number;
    /** Extra class from the caller (layout only). */
    readonly className?: string;
    /** Optional help anchor rendered as `data-help`. */
    readonly helpId?: HelpAnchor;
}

/**
 * Share of star `index` (0-based) that is filled, 0 to 1.
 *
 * @param input - Options object.
 * @param input.value - The rating, already clamped.
 * @param input.index - 0-based star position.
 * @returns A number between 0 and 1.
 */
export function starFill({
    value,
    index
}: {
    readonly value: number;
    readonly index: number;
}): number {
    return Math.min(1, Math.max(0, value - index));
}

/**
 * The kit read-only star rating.
 *
 * @param props - See {@link RatingStarsProps}.
 * @returns A `<span role="img">` named by `label`.
 */
export function RatingStars({
    value,
    max = 5,
    label,
    showValue = false,
    valueText,
    locale = 'es',
    size = 16,
    className,
    helpId
}: RatingStarsProps) {
    const clamped = Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
    const drawn = roundToHalfStar({ rating: clamped });
    const stars = Array.from({ length: max }, (_, index) => index);
    return (
        <span
            {...helpAttr({ helpId })}
            role="img"
            aria-label={label}
            className={cx(styles.root, className)}
        >
            <span
                className={styles.stars}
                aria-hidden="true"
            >
                {stars.map((index) => (
                    <span
                        key={index}
                        className={styles.star}
                    >
                        <StarIcon
                            size={size}
                            weight="regular"
                            color="currentColor"
                            className={styles.empty}
                        />
                        <span
                            className={styles.fill}
                            style={{ inlineSize: `${starFill({ value: drawn, index }) * 100}%` }}
                        >
                            <StarIcon
                                size={size}
                                weight="fill"
                                color="currentColor"
                                className={styles.filled}
                            />
                        </span>
                    </span>
                ))}
            </span>
            {showValue ? (
                <span
                    className={styles.value}
                    aria-hidden="true"
                >
                    {valueText ?? formatRating({ value: clamped, locale })}
                </span>
            ) : null}
        </span>
    );
}
