/**
 * @file UnitOriginMark.tsx
 * @description The mark of an origin in the calendar of a complex or hotel (HOS-55). A bar on a
 * phone has no room for the name of the origin, and color alone does not say it: Airbnb, Booking
 * and the other calendars show their letter. The legend shows the same marks.
 */

import { EditIcon, GoogleIcon } from '@repo/icons';
import { OccupancySourceEnum } from '@repo/schemas';
import styles from './UnitCalendarSection.module.css';

const ICONS = {
    [OccupancySourceEnum.MANUAL]: EditIcon,
    [OccupancySourceEnum.GOOGLE_CALENDAR]: GoogleIcon
} as const;

/** The same letters in the three languages: two are brands, and Otro, Other and Outro share it. */
const LETTERS = {
    [OccupancySourceEnum.AIRBNB]: 'A',
    [OccupancySourceEnum.BOOKING]: 'B',
    [OccupancySourceEnum.OTHER]: 'O'
} as const;

/**
 * The mark of an origin. It is decorative for a screen reader: the bar and the legend name it.
 *
 * @param props.source - The origin of the occupancy
 */
export function UnitOriginMark({ source }: { readonly source: OccupancySourceEnum }) {
    if (source === OccupancySourceEnum.MANUAL || source === OccupancySourceEnum.GOOGLE_CALENDAR) {
        const Icon = ICONS[source];
        return (
            <Icon
                size={12}
                weight="regular"
                aria-hidden="true"
                className={styles.originMark}
            />
        );
    }
    return (
        <span
            className={styles.originLetter}
            aria-hidden="true"
        >
            {LETTERS[source]}
        </span>
    );
}
