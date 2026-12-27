import { BaseContract, parseEther } from "ethers";
import hre from "hardhat";
import { getContractData } from "../helpers/contractData.js";
import { MockMintableToken } from "../types/ethers-contracts/index.js";

const { ethers } = await hre.network.create();

const signers = await ethers.getSigners();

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
await mt01.mint(signers[0].address, parseEther("100"));
await mt02.mint(signers[0].address, parseEther("100"));
