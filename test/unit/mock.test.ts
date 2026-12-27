import { expect } from "chai";
import hre from "hardhat";
import { SnapshotRestorer } from "@nomicfoundation/hardhat-network-helpers/types";

const { ethers, networkHelpers } = await hre.network.create();
const signers = await ethers.getSigners();

describe("Mock ERC20 Token", () => {
  let snapshot: SnapshotRestorer;
  let contracts: Record<string, any>;
  before(async function () {
    const mintableToken01 = await ethers.deployContract("MockMintableToken", [
      "MintableToken01",
      "MT01",
      ethers.parseEther("10"),
    ]);
    const mintableToken01Address = await mintableToken01.getAddress();

    const mintableToken02 = await ethers.deployContract("MockMintableToken", [
      "MintableToken02",
      "MT02",
      ethers.parseEther("10"),
    ]);
    const mintableToken02Address = await mintableToken01.getAddress();

    contracts = {
      mintableToken01,
      mintableToken01Address,
      mintableToken02,
      mintableToken02Address,
    };

    snapshot = await networkHelpers.takeSnapshot();
  });

  beforeEach(async function () {
    await snapshot.restore();
  });

  it("Owner can mint infinite amount of tokens", async function () {
    const { mintableToken01 } = contracts;
    await mintableToken01
      .connect(signers[0])
      .mint(signers[0].address, ethers.parseEther("5000"));

    expect(await mintableToken01.balanceOf(signers[0].address)).to.equal(
      ethers.parseEther("5000"),
    );
  });

  it("Not Owner cannot mint more than max amount", async function () {
    const { mintableToken01 } = contracts;
    await expect(
      mintableToken01
        .connect(signers[1])
        .mint(signers[1].address, ethers.parseEther("5000")),
    ).to.be.revertedWithCustomError(mintableToken01, "InvalidMintAmount");
  });

  it("Not Owner can mint less than max amount", async function () {
    const { mintableToken01 } = contracts;
    await mintableToken01
      .connect(signers[1])
      .mint(signers[1].address, ethers.parseEther("10"));

    expect(await mintableToken01.balanceOf(signers[1].address)).to.equal(
      ethers.parseEther("10"),
    );
  });

  it("Not Owner cannot mint twice a day", async function () {
    const { mintableToken01 } = contracts;
    await mintableToken01
      .connect(signers[1])
      .mint(signers[1].address, ethers.parseEther("10"));

    expect(await mintableToken01.balanceOf(signers[1].address)).to.equal(
      ethers.parseEther("10"),
    );

    await expect(
      mintableToken01
        .connect(signers[1])
        .mint(signers[1].address, ethers.parseEther("10")),
    ).to.be.revertedWithCustomError(mintableToken01, "UserMintedToday");
  });
});
