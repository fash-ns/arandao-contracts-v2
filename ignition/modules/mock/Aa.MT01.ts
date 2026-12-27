import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { parseEther } from "ethers";

export default buildModule("Token01", (m) => {
  const token = m.contract("MockMintableToken", [
    "MintableToken01",
    "MT01",
    parseEther("10"),
  ]);

  return { token };
});
