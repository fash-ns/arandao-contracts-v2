import hre from "hardhat";
import { getContractData } from "../helpers/contractData.js";
import { BaseContract } from "ethers";
import {
  AssetRightsCoin,
  DNMCore,
  FastValue,
} from "../types/ethers-contracts/index.js";
import { parseError } from "./utils.js";

const { ethers } = await hre.network.create();
const signers = await ethers.getSigners();
const owner = signers[0];
const geneology = signers[1];

const usdt = getContractData("usdt");
const usdtContract = new BaseContract(
  usdt.address,
  usdt.abi,
  owner,
) as AssetRightsCoin;

const core = getContractData("core");
const coreContract = new BaseContract(core.address, core.abi, owner) as DNMCore;

const fastValue = getContractData("fastValue");
const fastValueContract = new BaseContract(
  fastValue.address,
  fastValue.abi,
  owner,
) as FastValue;

// const fvBalance = await usdtContract.balanceOf(fastValue.address);

// const walletBalanceBefore = await usdtContract.balanceOf(geneology.address);

// console.log("setTotalMonthlyFv")
// const totalMonthFvTx = await fastValueContract.setTotalMonthlyFv(
//   [21],
//   [2],
//   [fvBalance.toString()],
// );

// const userId = await coreContract.getUserIdByAddress(geneology.address);

console.log("setUserMonthlyFv");
const userFvTx = await fastValueContract.setUserMonthlyFv(
  5350n,
  [21],
  [2],
  [false],
);

console.log(userFvTx.hash);

// console.log("withdrawFastValueShare")
// console.log(parseError(fastValue.abi, "0x670a68cc"));
// const withdrawTx = await fastValueContract
//   .connect(geneology)
//   .withdrawFastValueShare(21);

// const walletBalanceAfter = await usdtContract.balanceOf(geneology.address);

// console.log({
//     walletBalanceBefore,
//     walletBalanceAfter
// })
