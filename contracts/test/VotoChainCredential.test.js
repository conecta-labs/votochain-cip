const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");

describe("VotoChainCredential - credencial SBT (ERC-721 + ERC-5192)", function () {
  async function fixture() {
    const [deployer, minter, holder, other, spender] = await ethers.getSigners();
    const Credential = await ethers.getContractFactory("VotoChainCredential");
    const credential = await Credential.deploy();
    await credential.waitForDeployment();

    const MINTER_ROLE = await credential.MINTER_ROLE();
    await credential.grantRole(MINTER_ROLE, minter.address);

    const electionId = ethers.id("election-demo");
    const voterId = ethers.id("voter-demo");
    const tokenId = await credential.tokenIdFor(electionId, voterId);

    return { deployer, minter, holder, other, spender, credential, MINTER_ROLE, electionId, voterId, tokenId };
  }

  it("expone metadatos, roles y tokenId determinista", async function () {
    const { deployer, minter, credential, MINTER_ROLE, electionId, voterId, tokenId } =
      await loadFixture(fixture);

    expect(await credential.name()).to.equal("VotoChain Credential");
    expect(await credential.symbol()).to.equal("VCHC");
    expect(await credential.DEFAULT_ADMIN_ROLE()).to.equal(ethers.ZeroHash);
    expect(await credential.hasRole(ethers.ZeroHash, deployer.address)).to.equal(true);
    expect(await credential.hasRole(MINTER_ROLE, minter.address)).to.equal(true);
    expect(MINTER_ROLE).to.equal(ethers.id("MINTER_ROLE"));

    const expectedTokenId = BigInt(
      ethers.keccak256(
        ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32"], [electionId, voterId])
      )
    );
    expect(tokenId).to.equal(expectedTokenId);
    expect(await credential.tokenIdFor(electionId, voterId)).to.equal(tokenId);
  });

  it("solo MINTER_ROLE puede acunar y valida datos de entrada", async function () {
    const { minter, holder, other, credential, MINTER_ROLE, electionId, voterId, tokenId } =
      await loadFixture(fixture);

    await expect(
      credential.connect(holder).mint(holder.address, electionId, voterId)
    )
      .to.be.revertedWithCustomError(credential, "AccessControlUnauthorizedAccount")
      .withArgs(holder.address, MINTER_ROLE);

    await expect(
      credential.connect(minter).mint(ethers.ZeroAddress, electionId, voterId)
    ).to.be.revertedWithCustomError(credential, "InvalidCredentialData");
    await expect(
      credential.connect(minter).mint(holder.address, ethers.ZeroHash, voterId)
    ).to.be.revertedWithCustomError(credential, "InvalidCredentialData");
    await expect(
      credential.connect(minter).mint(holder.address, electionId, ethers.ZeroHash)
    ).to.be.revertedWithCustomError(credential, "InvalidCredentialData");

    const tx = credential.connect(minter).mint(holder.address, electionId, voterId);
    await expect(tx)
      .to.emit(credential, "Transfer")
      .withArgs(ethers.ZeroAddress, holder.address, tokenId)
      .and.to.emit(credential, "Locked")
      .withArgs(tokenId)
      .and.to.emit(credential, "CredentialMinted")
      .withArgs(tokenId, electionId, voterId, holder.address, anyValue);

    expect(await credential.ownerOf(tokenId)).to.equal(holder.address);
    expect(await credential.balanceOf(holder.address)).to.equal(1n);
    expect(await credential.isValid(tokenId)).to.equal(true);
    expect(await credential.isValidFor(tokenId, holder.address)).to.equal(true);
    expect(await credential.isValidFor(tokenId, other.address)).to.equal(false);
    expect(await credential.locked(tokenId)).to.equal(true);
    expect(await credential.tokenURI(tokenId)).to.equal("");
    expect(await credential.activeCredentialCount()).to.equal(1n);

    const cred = await credential.credentialOf(tokenId);
    expect(cred.electionId).to.equal(electionId);
    expect(cred.voterId).to.equal(voterId);
    expect(cred.active).to.equal(true);
    expect(cred.issuedAt).to.be.greaterThan(0n);

    await expect(
      credential.connect(minter).mint(other.address, electionId, voterId)
    )
      .to.be.revertedWithCustomError(credential, "CredentialAlreadyMinted")
      .withArgs(tokenId);
  });

  it("implementa ERC-5192 y ERC-165 correctamente", async function () {
    const { minter, holder, credential, electionId, voterId, tokenId } = await loadFixture(fixture);
    await credential.connect(minter).mint(holder.address, electionId, voterId);

    // ERC-5192 interface id = 0xb45a3c0e (selector de locked(uint256))
    expect(await credential.supportsInterface("0xb45a3c0e")).to.equal(true);
    expect(await credential.supportsInterface("0x80ac58cd")).to.equal(true); // ERC-721
    expect(await credential.supportsInterface("0x5b5e139f")).to.equal(true); // ERC-721 Metadata
    expect(await credential.supportsInterface("0x01ffc9a7")).to.equal(true); // ERC-165
    expect(await credential.supportsInterface("0x7965db0b")).to.equal(true); // AccessControl
    expect(await credential.supportsInterface("0xffffffff")).to.equal(false);

    await expect(credential.locked(tokenId + 1n))
      .to.be.revertedWithCustomError(credential, "ERC721NonexistentToken")
      .withArgs(tokenId + 1n);
  });

  it("bloquea transferencias, aprobaciones y safeTransferFrom", async function () {
    const { minter, holder, other, spender, credential, electionId, voterId, tokenId } =
      await loadFixture(fixture);
    await credential.connect(minter).mint(holder.address, electionId, voterId);

    await expect(
      credential.connect(holder).transferFrom(holder.address, other.address, tokenId)
    )
      .to.be.revertedWithCustomError(credential, "CredentialNotTransferable")
      .withArgs(tokenId);
    await expect(
      credential
        .connect(holder)
        ["safeTransferFrom(address,address,uint256)"](holder.address, other.address, tokenId)
    )
      .to.be.revertedWithCustomError(credential, "CredentialNotTransferable")
      .withArgs(tokenId);
    await expect(
      credential
        .connect(holder)
        ["safeTransferFrom(address,address,uint256,bytes)"](
          holder.address,
          other.address,
          tokenId,
          "0x1234"
        )
    )
      .to.be.revertedWithCustomError(credential, "CredentialNotTransferable")
      .withArgs(tokenId);

    // Aprobaciones deshabilitadas: no se puede delegar la transferencia.
    await expect(credential.connect(holder).approve(spender.address, tokenId)).to.be.revertedWithCustomError(
      credential,
      "ApprovalsDisabled"
    );
    await expect(
      credential.connect(holder).setApprovalForAll(spender.address, true)
    ).to.be.revertedWithCustomError(credential, "ApprovalsDisabled");
    expect(await credential.getApproved(tokenId)).to.equal(ethers.ZeroAddress);
    expect(await credential.isApprovedForAll(holder.address, spender.address)).to.equal(false);

    // Un operador sin autorizacion tampoco puede transferir.
    await expect(
      credential.connect(spender).transferFrom(holder.address, other.address, tokenId)
    ).to.be.revertedWithCustomError(credential, "CredentialNotTransferable")
      .withArgs(tokenId);

    expect(await credential.ownerOf(tokenId)).to.equal(holder.address);
    expect(await credential.isValidFor(tokenId, holder.address)).to.equal(true);
  });

  it("revoca/quema solo con MINTER_ROLE y permite reacuñar con el mismo tokenId", async function () {
    const { minter, holder, other, credential, MINTER_ROLE, electionId, voterId, tokenId } =
      await loadFixture(fixture);
    await credential.connect(minter).mint(holder.address, electionId, voterId);

    await expect(credential.connect(holder).revoke(tokenId))
      .to.be.revertedWithCustomError(credential, "AccessControlUnauthorizedAccount")
      .withArgs(holder.address, MINTER_ROLE);

    await expect(credential.connect(minter).revoke(tokenId))
      .to.emit(credential, "Transfer")
      .withArgs(holder.address, ethers.ZeroAddress, tokenId)
      .and.to.emit(credential, "CredentialBurned")
      .withArgs(tokenId, electionId, voterId, holder.address);

    await expect(credential.ownerOf(tokenId))
      .to.be.revertedWithCustomError(credential, "ERC721NonexistentToken")
      .withArgs(tokenId);
    await expect(credential.locked(tokenId))
      .to.be.revertedWithCustomError(credential, "ERC721NonexistentToken")
      .withArgs(tokenId);
    await expect(credential.tokenURI(tokenId))
      .to.be.revertedWithCustomError(credential, "ERC721NonexistentToken")
      .withArgs(tokenId);
    expect(await credential.isValid(tokenId)).to.equal(false);
    expect(await credential.isValidFor(tokenId, holder.address)).to.equal(false);
    expect(await credential.activeCredentialCount()).to.equal(0n);

    const burned = await credential.credentialOf(tokenId);
    expect(burned.electionId).to.equal(electionId);
    expect(burned.voterId).to.equal(voterId);
    expect(burned.active).to.equal(false);

    await expect(credential.connect(minter).revoke(tokenId))
      .to.be.revertedWithCustomError(credential, "ERC721NonexistentToken")
      .withArgs(tokenId);

    // Reemision: mismo tokenId determinista, ahora en otra billetera.
    await time.increase(10);
    await expect(credential.connect(minter).mint(other.address, electionId, voterId))
      .to.emit(credential, "Locked")
      .withArgs(tokenId)
      .and.to.emit(credential, "CredentialMinted")
      .withArgs(tokenId, electionId, voterId, other.address, anyValue);

    expect(await credential.ownerOf(tokenId)).to.equal(other.address);
    expect(await credential.locked(tokenId)).to.equal(true);
    expect(await credential.isValid(tokenId)).to.equal(true);
    expect(await credential.activeCredentialCount()).to.equal(1n);
    const reminted = await credential.credentialOf(tokenId);
    expect(reminted.active).to.equal(true);
    expect(reminted.issuedAt).to.be.greaterThan(burned.issuedAt);

    // La nueva credencial sigue siendo intransferible.
    await expect(
      credential.connect(other).transferFrom(other.address, holder.address, tokenId)
    )
      .to.be.revertedWithCustomError(credential, "CredentialNotTransferable")
      .withArgs(tokenId);

    // Quemar y volver a acunar no deja estados inconsistentes.
    await expect(credential.connect(minter).revoke(tokenId))
      .to.emit(credential, "CredentialBurned")
      .withArgs(tokenId, electionId, voterId, other.address);
    expect(await credential.activeCredentialCount()).to.equal(0n);
    // Quemar un token inexistente revierte antes de revisar `active`.
    await expect(credential.connect(minter).revoke(tokenId))
      .to.be.revertedWithCustomError(credential, "ERC721NonexistentToken")
      .withArgs(tokenId);
  });
});
