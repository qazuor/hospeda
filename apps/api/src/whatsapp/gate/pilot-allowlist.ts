/**
 * Pilot allowlist of the WhatsApp assistant (`HOSPEDA_WHATSAPP_PILOT_USER_IDS`).
 * Shared by the access gate and the «menu» (HOS-2971), so both apply the same rule.
 *
 * @module whatsapp/gate/pilot-allowlist
 */

/**
 * Whether a user passes the pilot allowlist. An unset or empty list lets
 * everyone through; otherwise only the listed ids pass (case-insensitive).
 *
 * @param input - The user id and the configured list (`undefined` when unset).
 * @returns `true` when the user may be answered.
 */
export function isInWhatsAppPilot(input: {
    readonly userId: string;
    readonly pilotUserIds: readonly string[] | undefined;
}): boolean {
    const { userId, pilotUserIds } = input;
    if (pilotUserIds === undefined || pilotUserIds.length === 0) return true;
    return pilotUserIds.some((id) => id.toLowerCase() === userId.toLowerCase());
}
