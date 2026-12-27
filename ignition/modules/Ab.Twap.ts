import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("TwapV2", (m) => {
  const c = m.contract("Twap", [
    "0x4bCB20F928E446cBD05ddD28576299399D82580E", // _token (ARC) _token
    "0xdac17f958d2ee523a2206206994597c13d831ec7", // _quoteToken (USDT) _quoteToken
    "0x88FfF42E43EEE71ab7A0Be9fc4f057eF366dB51e", // _lp (Address) _pair
  ]);

  return { c };
});
