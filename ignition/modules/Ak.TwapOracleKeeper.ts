import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("OracleKeeper", (m) => {
  const c = m.contract("OracleKeeper", [
    "0xD79Ff8D88B6150A86c8395D9a65dB795266d7521", // Twap address
    "0x0000000000000000000000000000000000000000", // Developer addr
  ]);

  return { c };
});
