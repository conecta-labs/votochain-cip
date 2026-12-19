// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC5192} from "./interfaces/IERC5192.sol";

/**
 * @title VotoChainCredential
 * @notice Credencial electoral digital intransferible (Soulbound Token, ERC-721 + ERC-5192).
 *
 * Reglas de diseno:
 * - No almacena ni expone datos personales: solo `electionId` y `voterId` (bytes32 derivados
 *   de UUID publicos mediante keccak256(utf8(uuid))). `tokenURI` devuelve cadena vacia.
 * - El `tokenId` es deterministico: uint256(keccak256(abi.encode(electionId, voterId))).
 *   Una credencial revocada (quemada) puede volver a acunarse con el mismo tokenId; la
 *   identidad electoral estable vive en `voterId`, no en el tokenId.
 * - Todas las transferencias entre cuentas estan bloqueadas en `_update`; aprobaciones
 *   deshabilitadas. Solo se permite acunar (from == 0) y quemar (to == 0).
 * - Solo una cuenta con `MINTER_ROLE` (en el despliegue, el contrato VotoChainElection)
 *   puede acunar y revocar. `DEFAULT_ADMIN_ROLE` administra roles, no acuna por si mismo.
 */
contract VotoChainCredential is ERC721, AccessControl, IERC5192 {
    /// @notice Rol autorizado para acunar (`mint`) y revocar/quemar (`revoke`) credenciales.
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");

    /// @notice Metadatos minimos de una credencial. Nunca contiene PII.
    struct Credential {
        bytes32 electionId;
        bytes32 voterId;
        uint64 issuedAt;
        bool active;
    }

    mapping(uint256 tokenId => Credential) private _credentials;
    uint256 private _activeCredentialCount;

    error InvalidCredentialData();
    error CredentialAlreadyMinted(uint256 tokenId);
    error CredentialNotActive(uint256 tokenId);
    error CredentialNotTransferable(uint256 tokenId);
    error ApprovalsDisabled();

    event CredentialMinted(
        uint256 indexed tokenId,
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        address to,
        uint64 issuedAt
    );
    event CredentialBurned(
        uint256 indexed tokenId,
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        address from
    );

    constructor() ERC721("VotoChain Credential", "VCHC") {
        // OpenZeppelin 5.x no asigna DEFAULT_ADMIN_ROLE automaticamente en el constructor.
        _grantRole(DEFAULT_ADMIN_ROLE, _msgSender());
    }

    /**
     * @notice Acuna una credencial intransferible para (electionId, voterId) en `to`.
     * @dev Solo MINTER_ROLE. Si la credencial fue revocada previamente, puede reacuñarse
     *      con el mismo tokenId determinista. No usa `_safeMint` para evitar callbacks de
     *      receptores contractuales (la billetera votante es EOA/MetaMask).
     */
    function mint(
        address to,
        bytes32 electionId,
        bytes32 voterId
    ) external onlyRole(MINTER_ROLE) returns (uint256 tokenId) {
        if (to == address(0) || electionId == bytes32(0) || voterId == bytes32(0)) {
            revert InvalidCredentialData();
        }

        tokenId = tokenIdFor(electionId, voterId);
        if (_ownerOf(tokenId) != address(0)) revert CredentialAlreadyMinted(tokenId);

        uint64 issuedAt = uint64(block.timestamp);
        _credentials[tokenId] = Credential({
            electionId: electionId,
            voterId: voterId,
            issuedAt: issuedAt,
            active: true
        });
        unchecked {
            _activeCredentialCount += 1;
        }

        _mint(to, tokenId);

        emit Locked(tokenId);
        emit CredentialMinted(tokenId, electionId, voterId, to, issuedAt);
    }

    /**
     * @notice Revoca y quema la credencial `tokenId`.
     * @dev Solo MINTER_ROLE. El historial (electionId, voterId, issuedAt) se conserva en
     *      `credentialOf` con `active == false` para auditoria.
     */
    function revoke(uint256 tokenId) external onlyRole(MINTER_ROLE) {
        address owner = _requireOwned(tokenId);
        Credential storage cred = _credentials[tokenId];
        if (!cred.active) revert CredentialNotActive(tokenId);

        cred.active = false;
        unchecked {
            _activeCredentialCount -= 1;
        }
        _burn(tokenId);

        emit CredentialBurned(tokenId, cred.electionId, cred.voterId, owner);
    }

    /**
     * @notice ERC-5192: devuelve true mientras el token exista. Revierte si no existe.
     */
    function locked(uint256 tokenId) external view override returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    /// @notice tokenId determinista para una pareja (electionId, voterId).
    function tokenIdFor(bytes32 electionId, bytes32 voterId) public pure returns (uint256) {
        return uint256(keccak256(abi.encode(electionId, voterId)));
    }

    /// @notice true si el token existe y su credencial esta activa.
    function isValid(uint256 tokenId) public view returns (bool) {
        return _ownerOf(tokenId) != address(0) && _credentials[tokenId].active;
    }

    /// @notice true si el token existe, esta activo y pertenece a `account`.
    function isValidFor(uint256 tokenId, address account) external view returns (bool) {
        return isValid(tokenId) && _ownerOf(tokenId) == account;
    }

    /// @notice Metadatos de la credencial. Para un token nunca acunado devuelve ceros.
    function credentialOf(
        uint256 tokenId
    ) external view returns (bytes32 electionId, bytes32 voterId, uint64 issuedAt, bool active) {
        Credential storage cred = _credentials[tokenId];
        return (cred.electionId, cred.voterId, cred.issuedAt, cred.active);
    }

    /// @notice Numero de credenciales activas (acuñadas y no revocadas).
    function activeCredentialCount() external view returns (uint256) {
        return _activeCredentialCount;
    }

    // -------------------------------------------------------------------------
    // Soulbound: bloqueo total de transferencias y aprobaciones
    // -------------------------------------------------------------------------

    /// @dev Bloquea cualquier transferencia entre cuentas. Permite mint (from == 0) y burn (to == 0).
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) {
            revert CredentialNotTransferable(tokenId);
        }
        return super._update(to, tokenId, auth);
    }

    /// @notice Las aprobaciones ERC-721 estan deshabilitadas (el token es intransferible).
    function approve(address, uint256) public pure override {
        revert ApprovalsDisabled();
    }

    /// @notice Las aprobaciones ERC-721 estan deshabilitadas (el token es intransferible).
    function setApprovalForAll(address, bool) public pure override {
        revert ApprovalsDisabled();
    }

    /// @notice Sin URI ni metadatos: devuelve cadena vacia para no exponer ni almacenar PII.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return "";
    }

    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC721, AccessControl) returns (bool) {
        return interfaceId == type(IERC5192).interfaceId || super.supportsInterface(interfaceId);
    }
}
