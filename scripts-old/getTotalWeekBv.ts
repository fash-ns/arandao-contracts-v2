import hre from "hardhat";
import { getContractData } from "../helpers/contractData.js";
import { BaseContract } from "ethers";
import {
  AssetRightsCoin,
  DNMCore,
  FastValue,
} from "../types/ethers-contracts/index.js";
import { parseError } from "./utils.js";
import * as fs from "fs";

const { ethers } = await hre.network.create();
const signers = await ethers.getSigners();
const owner = signers[0];

const coreContractData = getContractData("core");

const fetchTotalBv = async (address: string, start: number, end: number) => {
  const coreContract = new BaseContract(
    address,
    coreContractData.abi,
    owner,
  ) as DNMCore;

  const map: Array<{ weekNo: number; bv: string }> = [];

  for (let i = start; i <= end; i++) {
    const bv = await coreContract.totalWeeklyBv(i);
    console.log(`Total BV for week #${i}: ${bv.toString()}`);
    map.push({ weekNo: i, bv: bv.toString() });
  }
  fs.writeFileSync("totalBvs.json", JSON.stringify(map, null, 2));
  //37,390.14
  //112,080.868397
};

// fetchTotalBv("0x282B01760c0300e73A88d5466D6DdDAC16Fb7C77", 0, 28);
fetchTotalBv("0x4cCFbF5DDa901876Ca4415E7cbcBE70349BD216F", 29, 50);
