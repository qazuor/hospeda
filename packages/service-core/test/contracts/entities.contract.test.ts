/**
 * Runs the generic CRUD contract once per registered `BaseCrudService` subclass
 * (HOS-2861). Add a service by adding its entry under `./entries/`, never here.
 */

import { runCrudContract } from './crud-contract';
import { CRUD_CONTRACT_REGISTRY } from './registry';

for (const entry of CRUD_CONTRACT_REGISTRY) {
    runCrudContract(entry);
}
