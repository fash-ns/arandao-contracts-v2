import { network } from "hardhat";
import { getContractData } from "../helpers/contractData.js";
import { NFTFundRaiseOrderBook } from "../types/ethers-contracts/index.js";
import type { Result } from "ethers";
import * as fs from "fs";

const { ethers } = await network.create();
const signers = await ethers.getSigners();
import "../scripts/utils-scripts/serializer";

const main = async () => {
  const activeListings = [];
  const orderBook = new ethers.BaseContract(
    "0xa131dc15f221cf99fa366f2E4E8A2424939a94D0",
    getContractData("fundraiseOrderBook").abi,
    signers[0],
  ) as NFTFundRaiseOrderBook;
  let orderId = 0;
  while (true) {
    orderId += 1;
    console.log(`Getting data for listing #${orderId}`);
    const listing = await orderBook.listings(orderId);
    if (listing.seller === ethers.ZeroAddress) break;
    else if (!listing.active) continue;
    else {
      activeListings.push((listing as unknown as Result).toObject(true));
    }
  }
  fs.writeFileSync(
    "./orderbookActiveOrders.json",
    JSON.stringify(activeListings, null, 2),
  );
  console.log("DONE");
};

main();
