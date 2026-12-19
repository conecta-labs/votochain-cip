// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/**
 * @title IERC5192
 * @notice Interfaz minima de tokens Soulbound (Minimal Soulbound NFT, EIP-5192).
 * @dev Un token ERC-5192 permanece bloqueado de forma permanente: `locked(tokenId)`
 *      devuelve `true` y se emite `Locked(tokenId)` al acunar. `Unlocked` se declara
 *      por completitud de la interfaz, pero VotoChainCredential nunca lo emite.
 */
interface IERC5192 {
    /// @notice Se emite cuando el token se bloquea (en este contrato, al acunarlo).
    event Locked(uint256 tokenId);

    /// @notice Se emite cuando el token se desbloquea (no usado: la credencial es intransferible).
    event Unlocked(uint256 tokenId);

    /// @notice Devuelve true si el token esta bloqueado. Debe revertir si el token no existe.
    function locked(uint256 tokenId) external view returns (bool);
}
