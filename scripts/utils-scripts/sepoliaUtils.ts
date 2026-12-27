import { BaseContract, parseEther } from "ethers";
import hre from "hardhat";
import { getContractData } from "../../helpers/contractData.js";
import { MockMintableToken } from "../../types/ethers-contracts/index.js";

const { ethers } = await hre.network.create();
const signers = await ethers.getSigners();

const getEthBalance = async (addr: string) => {
  let signerAddr;
  if (addr === "self") {
    signerAddr = signers[0].address;
  } else {
    signerAddr = addr;
  }
  const sellerBalance = await ethers.provider.getBalance(signerAddr);
  console.log({
    addr: signerAddr,
    balance: sellerBalance,
  });
};

const transferEth = async (destAddr: string, amount: bigint) => {
  await signers[0].sendTransaction({
    to: destAddr,
    value: amount,
  });
};

const mintTokens = async (addr: string, amount: bigint) => {
  const arcContract = getContractData("arc");
  const mt01 = new BaseContract(
    "0x0b29553650Bc1D650C224671d2347365d0cF93Cc",
    arcContract.abi,
    signers[0],
  ) as MockMintableToken;
  const mt02 = new BaseContract(
    "0x6F20901da50E5a226c9eD4Ee240f563225AeEBdD",
    arcContract.abi,
    signers[0],
  ) as MockMintableToken;
  const tx1 = await mt01.mint(addr, amount);
  console.log("token1", tx1.hash);
  await tx1.wait();
  const tx2 = await mt02.mint(addr, amount);
  console.log("token2", tx2.hash);
  await tx2.wait();
};

const getTokenBalance = async (addr: string) => {
  const arcContract = getContractData("arc");
  const mt01 = new BaseContract(
    "0x0b29553650Bc1D650C224671d2347365d0cF93Cc",
    arcContract.abi,
    signers[0],
  ) as MockMintableToken;
  const mt02 = new BaseContract(
    "0x6F20901da50E5a226c9eD4Ee240f563225AeEBdD",
    arcContract.abi,
    signers[0],
  ) as MockMintableToken;
  const token1Balance = await mt01.balanceOf(addr);
  const token2Balance = await mt02.balanceOf(addr);

  console.log({ token1Balance, token2Balance });
};

const main = async () => {
  const mohsenAddr = "0xb33283dde8ecf4e95461283ba1c1f683576dc6da";
  // await transferEth(mohsenAddr, parseEther("0.01"))
  // await getEthBalance(mohsenAddr);
  // await getEthBalance("self");
  // await mintTokens(mohsenAddr, parseEther("50"));
  await getTokenBalance(mohsenAddr);
};

main();
