import { Interface, type InterfaceAbi } from 'ethers';
import credentialArtifact from './abi/VotoChainCredential.json';
import electionArtifact from './abi/VotoChainElection.json';

/**
 * ABI final v1.0.0 del Carril 3, copiado desde:
 * - `contracts/exports/abi/VotoChainElection.json`
 * - `contracts/exports/abi/VotoChainCredential.json`
 *
 * No editar a mano: al actualizar el contrato, reemplazar estos JSON desde
 * `contracts/exports/abi/` y correr los tests. El ABI se importa como JSON
 * (los artefactos exportados tienen la forma `{ contractName, abi, ... }`).
 */
export const ELECTION_ABI_VERSION = String(
  (electionArtifact as { abiVersion?: string }).abiVersion ?? '1.0.0',
);

export const ELECTORAL_CONTRACT_ABI = electionArtifact.abi as unknown as InterfaceAbi;
export const CREDENTIAL_CONTRACT_ABI = credentialArtifact.abi as unknown as InterfaceAbi;

export const ELECTORAL_CONTRACT_INTERFACE = new Interface(ELECTORAL_CONTRACT_ABI);
export const CREDENTIAL_CONTRACT_INTERFACE = new Interface(CREDENTIAL_CONTRACT_ABI);

/** Código numérico de `scope` de cédula usado por el contrato. */
export const BALLOT_SCOPE_CODE = {
  CONSEJO_NACIONAL: 0,
  CONSEJO_DEPARTAMENTAL: 1,
  CAPITULO: 2,
} as const;
