const CONTROL_BY_PATH: Readonly<Record<string, string>> = {
    name: 'name',
    'recurrence.frequency': 'frequency',
    'recurrence.timeOfDayMinutes': 'time',
    'recurrence.weekday': 'weekday',
    'recurrence.dayOfMonth': 'monthDay',
    endsAt: 'endsAt',
    maxEditions: 'maxEditions',
    contentType: 'contentType',
    softCapPolicy: 'softCapPolicy',
    catchUpWindowHours: 'catchUpWindowHours',
    enabledLocales: 'enabledLocales'
};

/**
 * Name of the control that edits a path of a schedule request body. A path without a
 * control of its own answers `_form`.
 */
export function scheduleFieldPath({
    path,
    locales = []
}: {
    readonly path: string;
    /** Locales in the order their bodies travel. */
    readonly locales?: readonly string[];
}): string {
    const own = path.replace(/^version\./, '');
    const body = /^bodies\.(\d+)\.(subject|publicName)$/.exec(own);
    if (body) {
        const locale = locales[Number(body[1])];
        return locale ? `bodies.${locale}.${body[2]}` : '_form';
    }
    return CONTROL_BY_PATH[own] ?? '_form';
}
