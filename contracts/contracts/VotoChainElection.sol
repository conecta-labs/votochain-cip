// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {VotoChainCredential} from "./VotoChainCredential.sol";

/**
 * @title VotoChainElection
 * @notice Proceso electoral verificable para VotoChain CIP: configuracion de eleccion,
 *         cedulas (ballots) y opciones (listas), padron, credenciales SBT, apertura/cierre,
 *         emision de voto unico por (electionId, voterId, ballotId), conteo y consultas publicas.
 *
 * Identidad y privacidad:
 * - Todos los IDs son bytes32 = keccak256(utf8(uuid_publico)) calculados fuera de la cadena.
 * - `bytes32(0)` esta reservado para el voto en blanco y no puede usarse como ID.
 * - El contrato no almacena DNI, nombres, correos ni hashes simples de datos personales.
 * - El voto llega directamente desde la billetera del votante (msg.sender). El contrato SI
 *   revela en eventos/calldata/estado la relacion billetera-votante-seleccion: NO garantiza
 *   secreto electoral ni anonimato fuerte (eso requiere ZK/cifrado, fuera de este MVP).
 *
 * Roles (AccessControl):
 * - DEFAULT_ADMIN_ROLE: administra roles (despliegue/gobernanza).
 * - ADMIN_ELECTORAL_ROLE: crea/configura eleccion, cedulas y opciones; registra y actualiza
 *   padron en Preparacion; abre y cierra la eleccion.
 * - CREDENTIAL_ISSUER_ROLE: emite, revoca y reemplaza billetera de credenciales.
 * - VOTANTE no es un rol de escritura: se identifica por padron habilitado + credencial SBT activa
 *   y solo puede llamar a `castVote` desde su propia billetera.
 * - PERSONERO/AUDITOR no requiere rol: todas las consultas son publicas (view).
 *
 * Estados: Preparacion (0) -> Abierta (1) -> Cerrada (2). Sin estado Proclamada.
 */
contract VotoChainElection is AccessControl {
    // -------------------------------------------------------------------------
    // Roles y limites
    // -------------------------------------------------------------------------

    /// @notice Rol administrativo electoral. Hash = keccak256("ADMIN_ELECTORAL").
    bytes32 public constant ADMIN_ELECTORAL_ROLE = keccak256("ADMIN_ELECTORAL");

    /// @notice Rol emisor/revocador de credenciales. Hash = keccak256("CREDENTIAL_ISSUER").
    bytes32 public constant CREDENTIAL_ISSUER_ROLE = keccak256("CREDENTIAL_ISSUER");

    /// @notice Maximo de cedulas por eleccion (acota bucles de apertura y consultas).
    uint256 public constant MAX_BALLOTS_PER_ELECTION = 16;

    /// @notice Maximo de opciones/listas por cedula (acota bucles de resultados).
    uint256 public constant MAX_OPTIONS_PER_BALLOT = 64;

    /// @notice Longitud maxima en bytes UTF-8 de nombres de eleccion, cedula u opcion.
    uint256 public constant MAX_NAME_LENGTH = 96;

    /// @notice Tamano maximo de pagina para `getVoterIds`.
    uint256 public constant MAX_PAGE_SIZE = 100;

    // -------------------------------------------------------------------------
    // Tipos
    // -------------------------------------------------------------------------

    enum ElectionState {
        Preparacion,
        Abierta,
        Cerrada
    }

    enum BallotScope {
        Nacional,
        Departamental,
        Capitulo
    }

    struct Election {
        bytes32 electionId;
        string name;
        ElectionState state;
        bool exists;
        uint64 createdAt;
        uint64 openedAt;
        uint64 closedAt;
        uint32 ballotCount;
        uint32 voterCount;
        uint32 totalVotesCast;
    }

    struct Ballot {
        bytes32 ballotId;
        string name;
        BallotScope scope;
        bytes32 jurisdictionId;
        bool exists;
        uint32 optionCount;
        uint64 totalVotes;
        uint64 blankVotes;
    }

    struct Option {
        bytes32 optionId;
        string name;
        bool exists;
        uint64 votes;
    }

    struct Voter {
        bytes32 voterId;
        bytes32 departmentId;
        bytes32 chapterId;
        bool registered;
        bool enabled;
        uint64 registeredAt;
        uint64 updatedAt;
    }

    struct CredentialRecord {
        address wallet;
        uint256 tokenId;
        bool active;
        uint64 issuedAt;
        uint64 revokedAt;
        uint32 issuanceCount;
    }

    // -------------------------------------------------------------------------
    // Estado
    // -------------------------------------------------------------------------

    VotoChainCredential public immutable credentialContract;

    mapping(bytes32 electionId => Election) private _elections;
    mapping(bytes32 electionId => mapping(bytes32 ballotId => Ballot)) private _ballots;
    mapping(bytes32 electionId => bytes32[]) private _ballotIds;
    mapping(bytes32 electionId => mapping(bytes32 ballotId => mapping(bytes32 optionId => Option)))
        private _options;
    mapping(bytes32 electionId => mapping(bytes32 ballotId => bytes32[])) private _optionIds;
    mapping(bytes32 electionId => mapping(bytes32 voterId => Voter)) private _voters;
    mapping(bytes32 electionId => bytes32[]) private _voterIds;
    mapping(bytes32 electionId => mapping(bytes32 voterId => CredentialRecord)) private _credentials;
    mapping(bytes32 electionId => mapping(address wallet => bytes32 voterId)) private _walletToVoter;
    mapping(bytes32 electionId => mapping(bytes32 voterId => mapping(bytes32 ballotId => bool)))
        private _hasVoted;

    // -------------------------------------------------------------------------
    // Errores
    // -------------------------------------------------------------------------

    error InvalidElectionId();
    error InvalidBallotId();
    error InvalidVoterId();
    error InvalidOptionId();
    error InvalidName();
    error InvalidWallet();
    error InvalidVoterJurisdiction();
    error InvalidJurisdictionForScope(BallotScope scope, bytes32 jurisdictionId);
    error InvalidPageSize(uint256 limit);

    error ElectionNotFound(bytes32 electionId);
    error ElectionAlreadyExists(bytes32 electionId);
    error ElectionNotInPreparation(bytes32 electionId, ElectionState currentState);
    error ElectionNotOpen(bytes32 electionId, ElectionState currentState);
    error RevocationNotAllowed(bytes32 electionId, ElectionState currentState);

    error NoBallots(bytes32 electionId);
    error NoVoters(bytes32 electionId);
    error BallotHasNoOptions(bytes32 electionId, bytes32 ballotId);
    error TooManyBallots(bytes32 electionId);
    error TooManyOptions(bytes32 electionId, bytes32 ballotId);

    error BallotAlreadyExists(bytes32 electionId, bytes32 ballotId);
    error BallotNotFound(bytes32 electionId, bytes32 ballotId);
    error OptionAlreadyExists(bytes32 electionId, bytes32 ballotId, bytes32 optionId);
    error OptionNotFound(bytes32 electionId, bytes32 ballotId, bytes32 optionId);

    error VoterAlreadyRegistered(bytes32 electionId, bytes32 voterId);
    error VoterNotFound(bytes32 electionId, bytes32 voterId);
    error VoterNotEnabled(bytes32 electionId, bytes32 voterId);
    error VoterNotInJurisdiction(bytes32 electionId, bytes32 voterId, bytes32 ballotId);

    error CredentialAlreadyActive(bytes32 electionId, bytes32 voterId);
    error NoActiveCredential(bytes32 electionId, bytes32 voterId);
    error WalletAlreadyCredentialed(bytes32 electionId, address wallet);
    error NoCredentialForWallet(bytes32 electionId, address wallet);
    error CredentialNotValid(bytes32 electionId, bytes32 voterId);
    error SameWallet();

    error AlreadyVoted(bytes32 electionId, bytes32 voterId, bytes32 ballotId);

    // -------------------------------------------------------------------------
    // Eventos (sin datos personales)
    // -------------------------------------------------------------------------

    event ElectionCreated(bytes32 indexed electionId, string name);
    event BallotCreated(
        bytes32 indexed electionId,
        bytes32 indexed ballotId,
        BallotScope scope,
        bytes32 indexed jurisdictionId,
        string name
    );
    event OptionAdded(
        bytes32 indexed electionId,
        bytes32 indexed ballotId,
        bytes32 indexed optionId,
        string name
    );
    event VoterRegistered(
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        bytes32 departmentId,
        bytes32 chapterId
    );
    event VoterEnabledChanged(bytes32 indexed electionId, bytes32 indexed voterId, bool enabled);
    event VoterJurisdictionUpdated(
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        bytes32 departmentId,
        bytes32 chapterId
    );
    event CredentialIssued(
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        address indexed wallet,
        uint256 tokenId,
        uint32 issuanceCount
    );
    event CredentialRevoked(
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        address indexed wallet,
        uint256 tokenId
    );
    event WalletReplaced(
        bytes32 indexed electionId,
        bytes32 indexed voterId,
        address indexed oldWallet,
        address newWallet,
        uint256 tokenId
    );
    event ElectionOpened(bytes32 indexed electionId, uint64 openedAt);
    event ElectionClosed(bytes32 indexed electionId, uint64 closedAt);
    /// @dev optionId == bytes32(0) representa voto en blanco.
    event VoteCast(
        bytes32 indexed electionId,
        bytes32 indexed ballotId,
        bytes32 indexed voterId,
        bytes32 optionId
    );

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    constructor(address credentialAddress) {
        if (credentialAddress == address(0)) revert InvalidWallet();
        credentialContract = VotoChainCredential(credentialAddress);
        // OpenZeppelin 5.x no asigna DEFAULT_ADMIN_ROLE automaticamente en el constructor.
        _grantRole(DEFAULT_ADMIN_ROLE, _msgSender());
    }

    // -------------------------------------------------------------------------
    // Configuracion de eleccion, cedulas y opciones (ADMIN_ELECTORAL_ROLE, solo Preparacion)
    // -------------------------------------------------------------------------

    function createElection(
        bytes32 electionId,
        string calldata name
    ) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        if (electionId == bytes32(0)) revert InvalidElectionId();
        if (_elections[electionId].exists) revert ElectionAlreadyExists(electionId);
        _validateName(name);

        Election storage e = _elections[electionId];
        e.electionId = electionId;
        e.name = name;
        e.state = ElectionState.Preparacion;
        e.exists = true;
        e.createdAt = uint64(block.timestamp);

        emit ElectionCreated(electionId, name);
    }

    /**
     * @notice Crea una cedula. `scope` Nacional exige jurisdictionId == 0; Departamental y
     *         Capitulo exigen jurisdictionId != 0 (departmentId o chapterId del votante).
     */
    function createBallot(
        bytes32 electionId,
        bytes32 ballotId,
        string calldata name,
        BallotScope scope,
        bytes32 jurisdictionId
    ) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        if (ballotId == bytes32(0)) revert InvalidBallotId();
        if (_ballots[electionId][ballotId].exists) revert BallotAlreadyExists(electionId, ballotId);
        _validateName(name);
        if (e.ballotCount >= MAX_BALLOTS_PER_ELECTION) revert TooManyBallots(electionId);

        if (scope == BallotScope.Nacional) {
            if (jurisdictionId != bytes32(0)) {
                revert InvalidJurisdictionForScope(scope, jurisdictionId);
            }
        } else if (jurisdictionId == bytes32(0)) {
            revert InvalidJurisdictionForScope(scope, jurisdictionId);
        }

        _ballots[electionId][ballotId] = Ballot({
            ballotId: ballotId,
            name: name,
            scope: scope,
            jurisdictionId: jurisdictionId,
            exists: true,
            optionCount: 0,
            totalVotes: 0,
            blankVotes: 0
        });
        _ballotIds[electionId].push(ballotId);
        e.ballotCount += 1;

        emit BallotCreated(electionId, ballotId, scope, jurisdictionId, name);
    }

    /// @notice Agrega una opcion/lista a una cedula. `optionId == 0` esta reservado para voto en blanco.
    function addOption(
        bytes32 electionId,
        bytes32 ballotId,
        bytes32 optionId,
        string calldata name
    ) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) revert BallotNotFound(electionId, ballotId);
        if (optionId == bytes32(0)) revert InvalidOptionId();
        if (_options[electionId][ballotId][optionId].exists) {
            revert OptionAlreadyExists(electionId, ballotId, optionId);
        }
        _validateName(name);
        if (b.optionCount >= MAX_OPTIONS_PER_BALLOT) revert TooManyOptions(electionId, ballotId);

        _options[electionId][ballotId][optionId] = Option({
            optionId: optionId,
            name: name,
            exists: true,
            votes: 0
        });
        _optionIds[electionId][ballotId].push(optionId);
        b.optionCount += 1;

        emit OptionAdded(electionId, ballotId, optionId, name);
    }

    // -------------------------------------------------------------------------
    // Padron (ADMIN_ELECTORAL_ROLE, solo Preparacion)
    // -------------------------------------------------------------------------

    /// @notice Registra un votante habilitado. `departmentId` y `chapterId` son obligatorios y != 0.
    function registerVoter(
        bytes32 electionId,
        bytes32 voterId,
        bytes32 departmentId,
        bytes32 chapterId
    ) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        if (voterId == bytes32(0)) revert InvalidVoterId();
        if (departmentId == bytes32(0) || chapterId == bytes32(0)) {
            revert InvalidVoterJurisdiction();
        }
        if (_voters[electionId][voterId].registered) revert VoterAlreadyRegistered(electionId, voterId);

        uint64 nowTs = uint64(block.timestamp);
        _voters[electionId][voterId] = Voter({
            voterId: voterId,
            departmentId: departmentId,
            chapterId: chapterId,
            registered: true,
            enabled: true,
            registeredAt: nowTs,
            updatedAt: nowTs
        });
        _voterIds[electionId].push(voterId);
        e.voterCount += 1;

        emit VoterRegistered(electionId, voterId, departmentId, chapterId);
    }

    /**
     * @notice Habilita o deshabilita a un votante registrado. Solo en Preparacion.
     * @dev Durante Abierta no se puede alterar el padron. Deshabilitar no revoca la credencial;
     *      el voto exige ambas condiciones (habilitado + credencial activa).
     */
    function setVoterEnabled(
        bytes32 electionId,
        bytes32 voterId,
        bool enabled
    ) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        Voter storage v = _voters[electionId][voterId];
        if (!v.registered) revert VoterNotFound(electionId, voterId);

        v.enabled = enabled;
        v.updatedAt = uint64(block.timestamp);

        emit VoterEnabledChanged(electionId, voterId, enabled);
    }

    /// @notice Corrige la jurisdiccion (departamento/capitulo) de un votante. Solo en Preparacion.
    function setVoterJurisdiction(
        bytes32 electionId,
        bytes32 voterId,
        bytes32 departmentId,
        bytes32 chapterId
    ) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        Voter storage v = _voters[electionId][voterId];
        if (!v.registered) revert VoterNotFound(electionId, voterId);
        if (departmentId == bytes32(0) || chapterId == bytes32(0)) {
            revert InvalidVoterJurisdiction();
        }

        v.departmentId = departmentId;
        v.chapterId = chapterId;
        v.updatedAt = uint64(block.timestamp);

        emit VoterJurisdictionUpdated(electionId, voterId, departmentId, chapterId);
    }

    // -------------------------------------------------------------------------
    // Credenciales SBT (CREDENTIAL_ISSUER_ROLE)
    // -------------------------------------------------------------------------

    /**
     * @notice Emite (o reemite tras revocacion) la credencial SBT del votante en `wallet`.
     * @dev Solo en Preparacion. Exige votante registrado y habilitado, una sola credencial
     *      activa por votante y una sola credencial activa por billetera dentro de la eleccion.
     */
    function issueCredential(
        bytes32 electionId,
        bytes32 voterId,
        address wallet
    ) external onlyRole(CREDENTIAL_ISSUER_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        Voter storage v = _voters[electionId][voterId];
        if (!v.registered) revert VoterNotFound(electionId, voterId);
        if (!v.enabled) revert VoterNotEnabled(electionId, voterId);
        if (wallet == address(0)) revert InvalidWallet();

        CredentialRecord storage c = _credentials[electionId][voterId];
        if (c.active) revert CredentialAlreadyActive(electionId, voterId);
        if (_walletToVoter[electionId][wallet] != bytes32(0)) {
            revert WalletAlreadyCredentialed(electionId, wallet);
        }

        uint256 tokenId = credentialContract.mint(wallet, electionId, voterId);

        c.wallet = wallet;
        c.tokenId = tokenId;
        c.active = true;
        c.issuedAt = uint64(block.timestamp);
        c.revokedAt = 0;
        c.issuanceCount += 1;
        _walletToVoter[electionId][wallet] = voterId;

        emit CredentialIssued(electionId, voterId, wallet, tokenId, c.issuanceCount);
    }

    /**
     * @notice Revoca/quema la credencial activa del votante.
     * @dev Permitido en Preparacion y Abierta; prohibido en Cerrada. No borra el padron ni
     *      el historial de votos (`hasVoted`). Durante Abierta no se puede reemitir ni
     *      reemplazar billetera, por lo que un credencial revocada no puede volver a votar.
     */
    function revokeCredential(
        bytes32 electionId,
        bytes32 voterId
    ) external onlyRole(CREDENTIAL_ISSUER_ROLE) {
        Election storage e = _requireElection(electionId);
        if (e.state == ElectionState.Cerrada) revert RevocationNotAllowed(electionId, e.state);

        CredentialRecord storage c = _credentials[electionId][voterId];
        if (!c.active) revert NoActiveCredential(electionId, voterId);

        address wallet = c.wallet;
        uint256 tokenId = c.tokenId;

        c.active = false;
        c.revokedAt = uint64(block.timestamp);
        delete _walletToVoter[electionId][wallet];

        credentialContract.revoke(tokenId);

        emit CredentialRevoked(electionId, voterId, wallet, tokenId);
    }

    /**
     * @notice Reemplaza la billetera de un votante con credencial activa (quema y reacuña el SBT).
     * @dev Solo en Preparacion. Bloqueado en Abierta y Cerrada. `newWallet` no puede estar
     *      vinculada a otra credencial activa de la misma eleccion.
     */
    function replaceWallet(
        bytes32 electionId,
        bytes32 voterId,
        address newWallet
    ) external onlyRole(CREDENTIAL_ISSUER_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);

        CredentialRecord storage c = _credentials[electionId][voterId];
        if (!c.active) revert NoActiveCredential(electionId, voterId);
        if (newWallet == address(0)) revert InvalidWallet();

        address oldWallet = c.wallet;
        if (newWallet == oldWallet) revert SameWallet();
        if (_walletToVoter[electionId][newWallet] != bytes32(0)) {
            revert WalletAlreadyCredentialed(electionId, newWallet);
        }

        uint256 oldTokenId = c.tokenId;

        delete _walletToVoter[electionId][oldWallet];
        _walletToVoter[electionId][newWallet] = voterId;
        c.wallet = newWallet;
        c.issuedAt = uint64(block.timestamp);
        c.revokedAt = 0;
        c.issuanceCount += 1;

        credentialContract.revoke(oldTokenId);
        uint256 newTokenId = credentialContract.mint(newWallet, electionId, voterId);
        c.tokenId = newTokenId;

        emit CredentialRevoked(electionId, voterId, oldWallet, oldTokenId);
        emit CredentialIssued(electionId, voterId, newWallet, newTokenId, c.issuanceCount);
        emit WalletReplaced(electionId, voterId, oldWallet, newWallet, newTokenId);
    }

    // -------------------------------------------------------------------------
    // Apertura y cierre (ADMIN_ELECTORAL_ROLE)
    // -------------------------------------------------------------------------

    /**
     * @notice Abre la eleccion (Preparacion -> Abierta). Exige al menos una cedula, un votante
     *         registrado y al menos una opcion/listas por cedula.
     */
    function openElection(bytes32 electionId) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        _requirePreparacion(e);
        if (e.ballotCount == 0) revert NoBallots(electionId);
        if (e.voterCount == 0) revert NoVoters(electionId);

        bytes32[] storage ids = _ballotIds[electionId];
        for (uint256 i = 0; i < ids.length; ++i) {
            Ballot storage b = _ballots[electionId][ids[i]];
            if (b.optionCount == 0) revert BallotHasNoOptions(electionId, b.ballotId);
        }

        e.state = ElectionState.Abierta;
        e.openedAt = uint64(block.timestamp);

        emit ElectionOpened(electionId, e.openedAt);
    }

    /// @notice Cierra la eleccion (Abierta -> Cerrada). No se puede reabrir.
    function closeElection(bytes32 electionId) external onlyRole(ADMIN_ELECTORAL_ROLE) {
        Election storage e = _requireElection(electionId);
        if (e.state != ElectionState.Abierta) revert ElectionNotOpen(electionId, e.state);

        e.state = ElectionState.Cerrada;
        e.closedAt = uint64(block.timestamp);

        emit ElectionClosed(electionId, e.closedAt);
    }

    // -------------------------------------------------------------------------
    // Voto (msg.sender = billetera del votante con credencial activa)
    // -------------------------------------------------------------------------

    /**
     * @notice Emite el voto del remitente en una cedula. `optionId == bytes32(0)` = voto en blanco.
     * @dev Valida: eleccion abierta, cedula existente, credencial activa y propiedad de la
     *      billetera (verificada tambien en el SBT), votante habilitado, jurisdiccion,
     *      opcion existente (o blanco) y voto unico por (electionId, voterId, ballotId).
     *      El voto queda ligado a `voterId` (identidad estable), no al tokenId ni a la billetera.
     */
    function castVote(bytes32 electionId, bytes32 ballotId, bytes32 optionId) external {
        Election storage e = _requireElection(electionId);
        if (e.state != ElectionState.Abierta) revert ElectionNotOpen(electionId, e.state);

        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) revert BallotNotFound(electionId, ballotId);

        address wallet = _msgSender();
        bytes32 voterId = _walletToVoter[electionId][wallet];
        if (voterId == bytes32(0)) revert NoCredentialForWallet(electionId, wallet);

        Voter storage v = _voters[electionId][voterId];
        if (!v.enabled) revert VoterNotEnabled(electionId, voterId);

        CredentialRecord storage c = _credentials[electionId][voterId];
        if (!c.active || c.wallet != wallet || !credentialContract.isValidFor(c.tokenId, wallet)) {
            revert CredentialNotValid(electionId, voterId);
        }

        if (_hasVoted[electionId][voterId][ballotId]) {
            revert AlreadyVoted(electionId, voterId, ballotId);
        }

        if (!_isInJurisdiction(v, b)) {
            revert VoterNotInJurisdiction(electionId, voterId, ballotId);
        }

        if (optionId != bytes32(0)) {
            if (!_options[electionId][ballotId][optionId].exists) {
                revert OptionNotFound(electionId, ballotId, optionId);
            }
        }

        _hasVoted[electionId][voterId][ballotId] = true;
        b.totalVotes += 1;
        e.totalVotesCast += 1;
        if (optionId == bytes32(0)) {
            b.blankVotes += 1;
        } else {
            _options[electionId][ballotId][optionId].votes += 1;
        }

        emit VoteCast(electionId, ballotId, voterId, optionId);
    }

    // -------------------------------------------------------------------------
    // Consultas publicas (auditoria/personero sin permisos de escritura)
    // -------------------------------------------------------------------------

    function electionExists(bytes32 electionId) external view returns (bool) {
        return _elections[electionId].exists;
    }

    function getElection(bytes32 electionId) external view returns (Election memory) {
        return _requireElection(electionId);
    }

    function getElectionState(bytes32 electionId) external view returns (ElectionState) {
        return _requireElection(electionId).state;
    }

    /// @notice Lista todas las cedulas de la eleccion con sus totales (incluye voto en blanco).
    function getBallots(bytes32 electionId) external view returns (Ballot[] memory result) {
        _requireElection(electionId);
        bytes32[] storage ids = _ballotIds[electionId];
        result = new Ballot[](ids.length);
        for (uint256 i = 0; i < ids.length; ++i) {
            result[i] = _ballots[electionId][ids[i]];
        }
    }

    function getBallot(
        bytes32 electionId,
        bytes32 ballotId
    ) external view returns (Ballot memory) {
        _requireElection(electionId);
        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) revert BallotNotFound(electionId, ballotId);
        return b;
    }

    /// @notice Lista las opciones/listas de una cedula con su conteo de votos.
    function getOptions(
        bytes32 electionId,
        bytes32 ballotId
    ) external view returns (Option[] memory result) {
        if (!_ballots[electionId][ballotId].exists) revert BallotNotFound(electionId, ballotId);
        bytes32[] storage ids = _optionIds[electionId][ballotId];
        result = new Option[](ids.length);
        for (uint256 i = 0; i < ids.length; ++i) {
            result[i] = _options[electionId][ballotId][ids[i]];
        }
    }

    function getOption(
        bytes32 electionId,
        bytes32 ballotId,
        bytes32 optionId
    ) external view returns (Option memory) {
        if (!_ballots[electionId][ballotId].exists) revert BallotNotFound(electionId, ballotId);
        Option storage o = _options[electionId][ballotId][optionId];
        if (!o.exists) revert OptionNotFound(electionId, ballotId, optionId);
        return o;
    }

    /**
     * @notice Escrutinio de una cedula en arreglos planos (facil de consumir desde ethers):
     *         total de votos (incluye blanco), votos en blanco y votos por cada opcion.
     */
    function getBallotTally(
        bytes32 electionId,
        bytes32 ballotId
    )
        external
        view
        returns (
            uint64 totalVotes,
            uint64 blankVotes,
            bytes32[] memory optionIds,
            uint64[] memory optionVotes
        )
    {
        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) revert BallotNotFound(electionId, ballotId);

        bytes32[] storage ids = _optionIds[electionId][ballotId];
        uint256 len = ids.length;
        optionIds = new bytes32[](len);
        optionVotes = new uint64[](len);
        for (uint256 i = 0; i < len; ++i) {
            bytes32 optionId = ids[i];
            optionIds[i] = optionId;
            optionVotes[i] = _options[electionId][ballotId][optionId].votes;
        }
        return (b.totalVotes, b.blankVotes, optionIds, optionVotes);
    }

    function getVoter(
        bytes32 electionId,
        bytes32 voterId
    ) external view returns (Voter memory) {
        Voter storage v = _voters[electionId][voterId];
        if (!v.registered) revert VoterNotFound(electionId, voterId);
        return v;
    }

    /// @notice Paginacion acotada (limit entre 1 y MAX_PAGE_SIZE) del padron registrado.
    function getVoterIds(
        bytes32 electionId,
        uint256 offset,
        uint256 limit
    ) external view returns (bytes32[] memory result) {
        _requireElection(electionId);
        if (limit == 0 || limit > MAX_PAGE_SIZE) revert InvalidPageSize(limit);

        bytes32[] storage ids = _voterIds[electionId];
        uint256 len = ids.length;
        if (offset >= len) return new bytes32[](0);

        uint256 remaining = len - offset;
        uint256 count = limit < remaining ? limit : remaining;
        result = new bytes32[](count);
        for (uint256 i = 0; i < count; ++i) {
            result[i] = ids[offset + i];
        }
    }

    /// @notice Devuelve el registro de credencial (ceros si nunca se emitio). `active` indica vigencia.
    function getCredential(
        bytes32 electionId,
        bytes32 voterId
    ) external view returns (CredentialRecord memory) {
        _requireElection(electionId);
        return _credentials[electionId][voterId];
    }

    /// @notice voterId vinculado a una billetera con credencial activa; bytes32(0) si no existe.
    function getVoterIdByWallet(
        bytes32 electionId,
        address wallet
    ) external view returns (bytes32) {
        return _walletToVoter[electionId][wallet];
    }

    /// @notice true si el votante ya emitio voto en esa cedula (independiente de la billetera/token).
    function hasVoted(
        bytes32 electionId,
        bytes32 voterId,
        bytes32 ballotId
    ) external view returns (bool) {
        return _hasVoted[electionId][voterId][ballotId];
    }

    // Vistas planas de conveniencia (salidas simples, faciles de consumir por RPC/backend).

    /// @notice Total de votos de una cedula (incluye voto en blanco).
    function getBallotTotalVotes(bytes32 electionId, bytes32 ballotId) external view returns (uint64) {
        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) revert BallotNotFound(electionId, ballotId);
        return b.totalVotes;
    }

    /// @notice Votos en blanco de una cedula.
    function getBallotBlankVotes(bytes32 electionId, bytes32 ballotId) external view returns (uint64) {
        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) revert BallotNotFound(electionId, ballotId);
        return b.blankVotes;
    }

    /// @notice Votos de una opcion/lista valida (no usar bytes32(0): el blanco tiene su propia vista).
    function getOptionVotes(
        bytes32 electionId,
        bytes32 ballotId,
        bytes32 optionId
    ) external view returns (uint64) {
        if (!_ballots[electionId][ballotId].exists) revert BallotNotFound(electionId, ballotId);
        Option storage o = _options[electionId][ballotId][optionId];
        if (!o.exists) revert OptionNotFound(electionId, ballotId, optionId);
        return o.votes;
    }

    /// @notice true si el voterId esta registrado en el padron de la eleccion.
    function isVoterRegistered(bytes32 electionId, bytes32 voterId) external view returns (bool) {
        return _voters[electionId][voterId].registered;
    }

    /// @notice true si el voterId esta registrado y habilitado.
    function isVoterEnabled(bytes32 electionId, bytes32 voterId) external view returns (bool) {
        Voter storage v = _voters[electionId][voterId];
        return v.registered && v.enabled;
    }

    /// @notice true si el votante tiene credencial activa y el SBT la confirma valida para su billetera.
    function hasValidCredential(bytes32 electionId, bytes32 voterId) external view returns (bool) {
        CredentialRecord storage c = _credentials[electionId][voterId];
        return c.active && credentialContract.isValidFor(c.tokenId, c.wallet);
    }

    /**
     * @notice Consulta de elegibilidad para que frontend/backend no dupliquen reglas.
     *         Devuelve true solo si la billetera puede emitir voto ahora mismo en esa cedula.
     *         No revierte por condiciones de negocio (devuelve false).
     */
    function canVote(
        bytes32 electionId,
        address wallet,
        bytes32 ballotId
    ) external view returns (bool) {
        Election storage e = _elections[electionId];
        if (!e.exists || e.state != ElectionState.Abierta) return false;

        Ballot storage b = _ballots[electionId][ballotId];
        if (!b.exists) return false;

        bytes32 voterId = _walletToVoter[electionId][wallet];
        if (voterId == bytes32(0)) return false;

        Voter storage v = _voters[electionId][voterId];
        if (!v.enabled) return false;

        CredentialRecord storage c = _credentials[electionId][voterId];
        if (!c.active || c.wallet != wallet || !credentialContract.isValidFor(c.tokenId, wallet)) {
            return false;
        }
        if (_hasVoted[electionId][voterId][ballotId]) return false;
        return _isInJurisdiction(v, b);
    }

    // -------------------------------------------------------------------------
    // Helpers internos
    // -------------------------------------------------------------------------

    function _requireElection(bytes32 electionId) internal view returns (Election storage election) {
        election = _elections[electionId];
        if (!election.exists) revert ElectionNotFound(electionId);
    }

    function _requirePreparacion(Election storage election) internal view {
        if (election.state != ElectionState.Preparacion) {
            revert ElectionNotInPreparation(election.electionId, election.state);
        }
    }

    function _validateName(string calldata name) internal pure {
        uint256 len = bytes(name).length;
        if (len == 0 || len > MAX_NAME_LENGTH) revert InvalidName();
    }

    function _isInJurisdiction(
        Voter storage voter,
        Ballot storage ballot
    ) internal view returns (bool) {
        if (ballot.scope == BallotScope.Nacional) return true;
        if (ballot.scope == BallotScope.Departamental) {
            return voter.departmentId == ballot.jurisdictionId;
        }
        return voter.chapterId == ballot.jurisdictionId;
    }
}
