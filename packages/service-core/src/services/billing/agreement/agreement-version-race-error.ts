/** A guarded version or payer write lost its expected state; the whole transaction must abort. */
export class AgreementVersionRaceError extends Error {
    readonly reason = 'AGREEMENT_VERSION_NOT_APPLYING';

    constructor() {
        super('Agreement version state changed');
        this.name = 'AgreementVersionRaceError';
    }
}
