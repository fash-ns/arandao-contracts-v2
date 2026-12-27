import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { parseEther } from "ethers";

export default buildModule("Token02", (m) => {
  const token = m.contract("MockMintableToken", [
    "MintableToken02",
    "MT02",
    parseEther("10"),
  ]);

  return { token };
});
