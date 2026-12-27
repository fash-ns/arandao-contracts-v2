import { expect } from "chai";
import hre from "hardhat";
import { SnapshotRestorer } from "@nomicfoundation/hardhat-network-helpers/types";
import { createMarketTestHelpers } from "../../test-helpers/market-helpers.js";
import { parseEther, zeroAddress } from "viem";
import { anyValue } from "@nomicfoundation/hardhat-ethers-chai-matchers/withArgs";

const { ethers, networkHelpers } = await hre.network.create();
const signers = await ethers.getSigners();
const {
  deployContracts,
  mintArcForSigner,
  mockCreateProduct,
  mockCreateProductWithPrice,
} = createMarketTestHelpers(ethers, signers);

describe("Market and MarketToken", () => {
  let snapshot: SnapshotRestorer;
  let contracts: Awaited<ReturnType<typeof deployContracts>>;

  before(async () => {
    contracts = await deployContracts();
    await contracts.core.addWhiteListContract(contracts.marketAddress);
    await contracts.core.setAddresses(
      contracts.twapAddress,
      contracts.yieldPoolAddress,
      contracts.fvAddress,
    );
    snapshot = await networkHelpers.takeSnapshot();
  });

  beforeEach(async () => {
    await snapshot.restore();
  });

  it("Only deployer can set mint operator for marketToken", async () => {
    const { marketAddress, marketToken } = contracts;

    await expect(
      marketToken.connect(signers[1]).setMintOperator(marketAddress),
    ).to.be.revertedWith("Only deployer can call");

    await marketToken.setMintOperator(marketAddress);
    expect(await marketToken.mintOperator()).to.equal(marketAddress);
  });

  it("Only deployer can revoke deployer", async () => {
    const { marketToken } = contracts;

    await expect(
      marketToken.connect(signers[1]).revokeDeployer(),
    ).to.be.revertedWith("Only deployer can call");

    await marketToken.revokeDeployer();
    expect(await marketToken.deployer()).to.equal(zeroAddress);
  });

  it("Deployer cannot set mint operator after revoke", async () => {
    const { marketAddress, marketToken } = contracts;

    await marketToken.revokeDeployer();

    await expect(marketToken.setMintOperator(marketAddress)).to.be.revertedWith(
      "Only deployer can call",
    );
  });

  it("Only mint operator can mint", async () => {
    const { marketToken } = contracts;

    await expect(
      marketToken.mint(
        "0x0000000000000000000000000000000000000001",
        2,
        "sampleIpfsCid",
      ),
    ).to.be.revertedWith("Only mint operator can mint");
    await expect(
      marketToken
        .connect(signers[1])
        .mint("0x0000000000000000000000000000000000000001", 2, "sampleIpfsCid"),
    ).to.be.revertedWith("Only mint operator can mint");

    await marketToken.setMintOperator(signers[1]);

    await expect(
      marketToken
        .connect(signers[1])
        .mint("0x0000000000000000000000000000000000000001", 2, "sampleIpfsCid"),
    ).to.emit(marketToken, "TransferSingle");
    expect(
      await marketToken.balanceOf(
        "0x0000000000000000000000000000000000000001",
        1,
      ),
    ).to.equal(2);
    expect(await marketToken.uri(1)).to.equal("sampleIpfsCid");
  });

  it("Seller cannot lock ARC if there's not any", async () => {
    const { market } = contracts;

    await expect(market.lockSellerArc()).to.be.revertedWith(
      "Seller has less ARC balance than required.",
    );
  });

  it("Seller cannot lock ARC without approve", async () => {
    const { market, arc, core } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);

    await expect(
      market.connect(signers[1]).lockSellerArc(),
    ).to.be.revertedWithCustomError(arc, "ERC20InsufficientAllowance");
  });

  it("Seller can lock ARC", async () => {
    const { market, arc, core, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);

    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));

    await expect(market.connect(signers[1]).lockSellerArc()).to.emit(
      market,
      "SellerLockedArc",
    );
    expect(await arc.balanceOf(signers[1].address)).to.equal(0);
    expect(await arc.balanceOf(marketAddress)).to.equal(parseEther("1"));
  });

  it("Seller cannot withdraw ARC before a year", async () => {
    const { market, arc, core, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);

    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));

    await market.connect(signers[1]).lockSellerArc();

    await networkHelpers.time.increase(180 * 86400);

    await expect(
      market.connect(signers[1]).withdrawSellerArc(),
    ).to.be.revertedWithCustomError(market, "ArcWithdrawDurationIsNotOver");

    await networkHelpers.time.increase(185 * 86400);

    await expect(market.connect(signers[1]).withdrawSellerArc()).to.emit(
      market,
      "SellerWithdrawnArc",
    );
    expect(await arc.balanceOf(signers[1].address)).to.equal(parseEther("1"));
    expect(await arc.balanceOf(marketAddress)).to.equal(0);
  });

  it("Seller cannot withdraw ARC if it's not locked", async () => {
    const { market } = contracts;
    await expect(
      market.connect(signers[1]).withdrawSellerArc(),
    ).to.be.revertedWithCustomError(market, "MarketSellerArcNotLocked");
  });

  it("Seller cannot create product if ARC not locked", async () => {
    const { market } = contracts;

    await expect(
      market.createProduct(100 * 1e6, 50 * 1e6, 0, 0, 10, "sampleProduct"),
    ).to.be.revertedWithCustomError(market, "MarketSellerArcNotLocked");
  });

  it("Seller cannot create product with SV less than 1% of BV", async () => {
    const { market, marketToken, arc, core, marketAddress } = contracts;
    await marketToken.setMintOperator(marketAddress);
    await mintArcForSigner(core, arc, parseEther("1"), signers[0].address);

    await arc.approve(marketAddress, parseEther("1"));

    await market.lockSellerArc();

    await expect(
      market.createProduct(1000 * 1e6, 1 * 1e6, 0, 0, 10, "sampleProduct"),
    ).to.be.revertedWith("SV Should be greater than 1 percent of BV.");
  });

  it("Seller can create product", async () => {
    const { market, marketToken, arc, core, marketAddress } = contracts;
    await marketToken.setMintOperator(marketAddress);
    await mintArcForSigner(core, arc, parseEther("1"), signers[0].address);

    await arc.approve(marketAddress, parseEther("1"));

    await market.lockSellerArc();

    await expect(
      market.createProduct(1000 * 1e6, 10 * 1e6, 0, 0, 10, "sampleProduct"),
    ).to.emit(market, "ProductCreated");
  });

  it("Seller cannot set product status if it doesn't exist", async () => {
    const { market } = contracts;

    await expect(market.setProductStatus(1, true)).to.be.revertedWith(
      "Product not found",
    );
  });

  it("Seller cannot set product status for someone else", async () => {
    const { market, marketToken, core, arc, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    await expect(market.setProductStatus(1, true)).to.be.revertedWith(
      "Only seller can toggle product status",
    );
  });

  it("Seller can set product status his products", async () => {
    const { market, marketToken, core, arc, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    expect((await market.products(1)).active).to.be.true;
    await expect(market.connect(signers[1]).setProductStatus(1, false)).to.emit(
      market,
      "ProductStatusChanged",
    );
    expect((await market.products(1)).active).to.be.false;
  });

  it("Buyer cannot purchase not existed product", async () => {
    const { market } = contracts;
    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 2,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWith("Product not found");
  });

  it("Buyer cannot purchase more quantity than available", async () => {
    const { market, marketToken, core, arc, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 20,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWithCustomError(market, "MarketSellerInsufficientBalance");
  });

  it("Buyer cannot purchase own product", async () => {
    const { market, marketToken, core, arc, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    await expect(
      market.connect(signers[1]).purchaseProduct(
        [
          {
            productId: 1,
            quantity: 5,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWith("User cannot purchase his own product.");
  });

  it("Buyer cannot purchase without USDT balance", async () => {
    const { market, marketToken, core, arc, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    await expect(
      market.connect(signers[2]).purchaseProduct(
        [
          {
            productId: 1,
            quantity: 5,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWithCustomError(market, "MarketBuyerInsufficientBalance");
  });

  it("Buyer cannot purchase without USDT alowance", async () => {
    const { market, marketToken, core, arc, usdt, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 5,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWithCustomError(usdt, "ERC20InsufficientAllowance");
  });

  it("Buyer cannot purchase disabled product", async () => {
    const { market, marketToken, core, arc, usdt, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);
    await usdt.approve(marketAddress, 302 * 1e6);
    await market.connect(signers[1]).setProductStatus(1, false);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 2,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWithCustomError(market, "MarketProductInactive");
  });

  it("Buyer cannot purchase from seller who withdrawn locked ARC", async () => {
    const { market, marketToken, core, arc, usdt, marketAddress } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);
    await networkHelpers.time.increase(365 * 86400);
    await market.connect(signers[1]).withdrawSellerArc();
    await usdt.approve(marketAddress, 302 * 1e6);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 2,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.be.revertedWithCustomError(market, "MarketSellerArcNotLocked");
  });

  it("Buyer can purchase an existed product", async () => {
    const {
      market,
      marketToken,
      core,
      arc,
      usdt,
      marketAddress,
      coreAddress,
      fvAddress,
    } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await mockCreateProduct(market, marketToken, signers[1]);

    const buyerBalanceBefore = await usdt.balanceOf(signers[0].address);

    await usdt.approve(marketAddress, 302 * 1e6);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 2,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.emit(core, "OrderCreated");

    const buyerBalanceAfter = await usdt.balanceOf(signers[0].address);

    expect(buyerBalanceBefore - buyerBalanceAfter).to.equal(302 * 1e6);
    expect(
      await usdt.balanceOf("0x0000000000000000000000000000000000000010"),
    ).to.equal(4 * 1e6);
    expect(await usdt.balanceOf(signers[1].address)).to.equal(98 * 1e6);
    expect(await usdt.balanceOf(coreAddress)).to.equal(160 * 1e6);
    expect(await usdt.balanceOf(fvAddress)).to.equal(40 * 1e6);
    expect(await marketToken.balanceOf(signers[0].address, 1)).to.equal(2);
    expect(await marketToken.balanceOf(signers[1].address, 1)).to.equal(8);
  });

  it("Buyer can purchase multiple products", async () => {
    const {
      market,
      marketToken,
      core,
      arc,
      usdt,
      marketAddress,
      coreAddress,
      fvAddress,
    } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();
    await marketToken.setMintOperator(marketAddress);
    await mockCreateProductWithPrice(
      market,
      signers[1],
      BigInt(34 * 1e6),
      BigInt(66 * 1e6),
      0n,
    );
    await mockCreateProductWithPrice(
      market,
      signers[1],
      BigInt(34 * 1e6),
      BigInt(66 * 1e6),
      0n,
    );
    await mockCreateProductWithPrice(
      market,
      signers[1],
      BigInt(34 * 1e6),
      BigInt(66 * 1e6),
      0n,
    );

    const buyerBalanceBefore = await usdt.balanceOf(signers[0].address);

    await usdt.approve(marketAddress, 301.02 * 1e6);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 1,
          },
          {
            productId: 2,
            quantity: 1,
          },
          {
            productId: 3,
            quantity: 1,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.emit(core, "OrderCreated");

    const buyerBalanceAfter = await usdt.balanceOf(signers[0].address);

    expect(buyerBalanceBefore - buyerBalanceAfter).to.equal(301.02 * 1e6);
    expect(
      await usdt.balanceOf("0x0000000000000000000000000000000000000010"),
    ).to.equal(2.04 * 1e6);
    expect(await usdt.balanceOf(signers[1].address)).to.equal(196.98 * 1e6);
    expect(await usdt.balanceOf(coreAddress)).to.equal(81.6 * 1e6);
    expect(await usdt.balanceOf(fvAddress)).to.equal(20.4 * 1e6);
    expect(await marketToken.balanceOf(signers[0].address, 1)).to.equal(1);
    expect(await marketToken.balanceOf(signers[1].address, 1)).to.equal(9);
    expect(await marketToken.balanceOf(signers[0].address, 2)).to.equal(1);
    expect(await marketToken.balanceOf(signers[1].address, 2)).to.equal(9);
    expect(await marketToken.balanceOf(signers[0].address, 3)).to.equal(1);
    expect(await marketToken.balanceOf(signers[1].address, 3)).to.equal(9);
  });

  it("Buyer can purchase multiple products from multiple sellers", async () => {
    const {
      market,
      marketToken,
      core,
      arc,
      usdt,
      marketAddress,
      coreAddress,
      fvAddress,
    } = contracts;
    await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
    await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[1]).lockSellerArc();

    await mintArcForSigner(core, arc, parseEther("1"), signers[2].address);
    await arc.connect(signers[2]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[2]).lockSellerArc();

    await mintArcForSigner(core, arc, parseEther("1"), signers[3].address);
    await arc.connect(signers[3]).approve(marketAddress, parseEther("1"));
    await market.connect(signers[3]).lockSellerArc();

    await marketToken.setMintOperator(marketAddress);

    await mockCreateProductWithPrice(
      market,
      signers[1],
      BigInt(34 * 1e6),
      BigInt(66 * 1e6),
      0n,
    );
    await mockCreateProductWithPrice(
      market,
      signers[2],
      BigInt(34 * 1e6),
      BigInt(66 * 1e6),
      0n,
    );
    await mockCreateProductWithPrice(
      market,
      signers[3],
      BigInt(34 * 1e6),
      BigInt(66 * 1e6),
      0n,
    );

    const buyerBalanceBefore = await usdt.balanceOf(signers[0].address);

    await usdt.approve(marketAddress, 301.02 * 1e6);

    await expect(
      market.purchaseProduct(
        [
          {
            productId: 1,
            quantity: 1,
          },
          {
            productId: 2,
            quantity: 1,
          },
          {
            productId: 3,
            quantity: 1,
          },
        ],
        zeroAddress,
        0,
      ),
    ).to.emit(core, "OrderCreated");

    const buyerBalanceAfter = await usdt.balanceOf(signers[0].address);

    expect(buyerBalanceBefore - buyerBalanceAfter).to.equal(301.02 * 1e6);
    expect(
      await usdt.balanceOf("0x0000000000000000000000000000000000000010"),
    ).to.equal(2.04 * 1e6);
    expect(await usdt.balanceOf(signers[1].address)).to.equal(65.66 * 1e6);
    expect(await usdt.balanceOf(signers[2].address)).to.equal(65.66 * 1e6);
    expect(await usdt.balanceOf(signers[3].address)).to.equal(65.66 * 1e6);
    expect(await usdt.balanceOf(coreAddress)).to.equal(81.6 * 1e6);
    expect(await usdt.balanceOf(fvAddress)).to.equal(20.4 * 1e6);
    expect(await marketToken.balanceOf(signers[0].address, 1)).to.equal(1);
    expect(await marketToken.balanceOf(signers[1].address, 1)).to.equal(9);
    expect(await marketToken.balanceOf(signers[0].address, 2)).to.equal(1);
    expect(await marketToken.balanceOf(signers[2].address, 2)).to.equal(9);
    expect(await marketToken.balanceOf(signers[0].address, 3)).to.equal(1);
    expect(await marketToken.balanceOf(signers[3].address, 3)).to.equal(9);
  });

  describe("Direct sell value (dsv)", () => {
    const BV = 100n * 1_000_000n;
    const SV = 50n * 1_000_000n;
    const DSV = 10n * 1_000_000n;
    // payable = bv * 1.01 + sv + dsv
    const price = (dsv: bigint) => (BV * 101n) / 100n + SV + dsv;
    const sellerShare = SV - BV / 100n;

    // signers[1] is the seller. Products: 1 -> dsv 0, 2 -> dsv DSV
    const setupSellerAndProducts = async () => {
      const { market, marketToken, core, arc, marketAddress } = contracts;
      await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
      await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
      await market.connect(signers[1]).lockSellerArc();
      await marketToken.setMintOperator(marketAddress);
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n);
      await mockCreateProductWithPrice(market, signers[1], BV, SV, DSV);
    };

    // signers[0] buys a dsv=0 product to become the tree root
    const registerRoot = async () => {
      const { market, usdt, marketAddress } = contracts;
      await usdt.approve(marketAddress, price(0n));
      await market.purchaseProduct(
        [{ productId: 1, quantity: 1 }],
        zeroAddress,
        0,
      );
    };

    const fund = async (buyer: (typeof signers)[number], amount: bigint) => {
      const { usdt, marketAddress } = contracts;
      await usdt.transfer(buyer.address, amount);
      await usdt.connect(buyer).approve(marketAddress, amount);
    };

    it("Stores dsv on product and emits it in ProductCreated", async () => {
      const { market, marketToken, core, arc, marketAddress } = contracts;
      await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
      await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
      await market.connect(signers[1]).lockSellerArc();
      await marketToken.setMintOperator(marketAddress);

      await expect(
        market.connect(signers[1]).createProduct(BV, SV, DSV, 0, 10, "cid"),
      )
        .to.emit(market, "ProductCreated")
        .withArgs(signers[1].address, 1, BV, SV, DSV, 0, 10);
      expect((await market.products(1)).dsv).to.equal(DSV);

      await market.connect(signers[1]).createProduct(BV, SV, 0, 0, 10, "cid");
      expect((await market.products(2)).dsv).to.equal(0);
    });

    it("dsv = 0: no dsv transfer, no recipient needed (root with zero parent)", async () => {
      const { market, usdt, marketAddress } = contracts;
      await setupSellerAndProducts();
      const before = await usdt.balanceOf(signers[0].address);
      await usdt.approve(marketAddress, price(0n) * 2n);

      await expect(
        market.purchaseProduct([{ productId: 1, quantity: 2 }], zeroAddress, 0),
      ).to.not.emit(market, "DirectSellValuePaid");

      expect(before - (await usdt.balanceOf(signers[0].address))).to.equal(
        price(0n) * 2n,
      );
      expect(await usdt.balanceOf(marketAddress)).to.equal(0);
    });

    it("dsv = 0: registered buyer's parent receives nothing", async () => {
      const { market, usdt } = contracts;
      await setupSellerAndProducts();
      await registerRoot();
      await fund(signers[2], price(0n) * 2n);
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 1, quantity: 1 }],
          signers[0].address,
          0,
        );

      const rootBefore = await usdt.balanceOf(signers[0].address);
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 1, quantity: 1 }],
            signers[0].address,
            0,
          ),
      ).to.not.emit(market, "DirectSellValuePaid");
      expect(await usdt.balanceOf(signers[0].address)).to.equal(rootBefore);
    });

    it("Unregistered buyer: dsv goes to provided parentAddress", async () => {
      const { market, usdt, core, marketAddress, coreAddress, fvAddress } =
        contracts;
      await setupSellerAndProducts();
      await registerRoot();

      const qty = 3n;
      await fund(signers[2], price(DSV) * qty);
      expect(await core.getUserIdByAddress(signers[2].address)).to.equal(0);

      const parentBefore = await usdt.balanceOf(signers[0].address);
      const sellerBefore = await usdt.balanceOf(signers[1].address);
      const systemBefore =
        (await usdt.balanceOf(coreAddress)) +
        (await usdt.balanceOf(fvAddress)) +
        (await usdt.balanceOf("0x0000000000000000000000000000000000000010"));

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: qty }],
            signers[0].address,
            0,
          ),
      )
        .to.emit(market, "DirectSellValuePaid")
        .withArgs(signers[2].address, signers[0].address, DSV * qty);

      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
      expect(
        (await usdt.balanceOf(signers[0].address)) - parentBefore,
      ).to.equal(DSV * qty);
      expect(
        (await usdt.balanceOf(signers[1].address)) - sellerBefore,
      ).to.equal(sellerShare * qty);
      const systemAfter =
        (await usdt.balanceOf(coreAddress)) +
        (await usdt.balanceOf(fvAddress)) +
        (await usdt.balanceOf("0x0000000000000000000000000000000000000010"));
      // Core side gets everything except seller share and dsv
      expect(systemAfter - systemBefore).to.equal(
        (price(DSV) - sellerShare - DSV) * qty,
      );
      expect(await usdt.balanceOf(marketAddress)).to.equal(0);
      expect(await core.getUserIdByAddress(signers[2].address)).to.not.equal(0);
    });

    it("Registered buyer: dsv goes to tree parent, provided parentAddress is ignored", async () => {
      const { market, usdt } = contracts;
      await setupSellerAndProducts();
      await registerRoot();

      // signers[2] registers under root (signers[0])
      await fund(signers[2], price(0n) + price(DSV) * 2n);
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 1, quantity: 1 }],
          signers[0].address,
          0,
        );

      const rootBefore = await usdt.balanceOf(signers[0].address);
      const wrongBefore = await usdt.balanceOf(signers[3].address);

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: 2 }],
            signers[3].address,
            3,
          ),
      )
        .to.emit(market, "DirectSellValuePaid")
        .withArgs(signers[2].address, signers[0].address, DSV * 2n);

      expect((await usdt.balanceOf(signers[0].address)) - rootBefore).to.equal(
        DSV * 2n,
      );
      expect(await usdt.balanceOf(signers[3].address)).to.equal(wrongBefore);
    });

    it("Registered deeper buyer: dsv goes to direct parent, not root", async () => {
      const { market, usdt } = contracts;
      await setupSellerAndProducts();
      await registerRoot();

      await fund(signers[2], price(0n));
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 1, quantity: 1 }],
          signers[0].address,
          0,
        );

      await fund(signers[3], price(0n) + price(DSV));
      await market
        .connect(signers[3])
        .purchaseProduct(
          [{ productId: 1, quantity: 1 }],
          signers[2].address,
          0,
        );

      const rootBefore = await usdt.balanceOf(signers[0].address);
      const parentBefore = await usdt.balanceOf(signers[2].address);
      await market
        .connect(signers[3])
        .purchaseProduct([{ productId: 2, quantity: 1 }], zeroAddress, 0);

      expect(
        (await usdt.balanceOf(signers[2].address)) - parentBefore,
      ).to.equal(DSV);
      expect(await usdt.balanceOf(signers[0].address)).to.equal(rootBefore);
    });

    it("Mixed cart: dsv summed only over products with dsv > 0", async () => {
      const { market, usdt } = contracts;
      await setupSellerAndProducts();
      await registerRoot();

      const total = price(0n) * 2n + price(DSV) * 3n;
      await fund(signers[2], total);
      const parentBefore = await usdt.balanceOf(signers[0].address);

      await expect(
        market.connect(signers[2]).purchaseProduct(
          [
            { productId: 1, quantity: 2 },
            { productId: 2, quantity: 3 },
          ],
          signers[0].address,
          0,
        ),
      )
        .to.emit(market, "DirectSellValuePaid")
        .withArgs(signers[2].address, signers[0].address, DSV * 3n);

      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
      expect(
        (await usdt.balanceOf(signers[0].address)) - parentBefore,
      ).to.equal(DSV * 3n);
    });

    it("Reverts when dsv > 0 and no recipient (root / unregistered with zero parent)", async () => {
      const { market, usdt, marketAddress } = contracts;
      await setupSellerAndProducts();

      // Unregistered first buyer, zero parent
      await usdt.approve(marketAddress, price(DSV));
      await expect(
        market.purchaseProduct([{ productId: 2, quantity: 1 }], zeroAddress, 0),
      ).to.be.revertedWithCustomError(market, "MarketDsvRecipientNotFound");

      // Registered root, zero parent
      await registerRoot();
      await usdt.approve(marketAddress, price(DSV));
      await expect(
        market.purchaseProduct([{ productId: 2, quantity: 1 }], zeroAddress, 0),
      ).to.be.revertedWithCustomError(market, "MarketDsvRecipientNotFound");
    });

    it("Root buyer: dsv falls back to provided parentAddress", async () => {
      const { market, usdt, marketAddress } = contracts;
      await setupSellerAndProducts();
      await registerRoot();

      await usdt.approve(marketAddress, price(DSV));
      const before = await usdt.balanceOf(signers[4].address);
      await expect(
        market.purchaseProduct(
          [{ productId: 2, quantity: 1 }],
          signers[4].address,
          0,
        ),
      )
        .to.emit(market, "DirectSellValuePaid")
        .withArgs(signers[0].address, signers[4].address, DSV);
      expect((await usdt.balanceOf(signers[4].address)) - before).to.equal(DSV);
    });

    it("Reverts when unregistered buyer passes self as parent", async () => {
      const { market } = contracts;
      await setupSellerAndProducts();
      await registerRoot();
      await fund(signers[2], price(DSV));

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: 1 }],
            signers[2].address,
            0,
          ),
      ).to.be.revertedWithCustomError(market, "MarketDsvRecipientNotFound");
    });

    it("Buyer balance check includes dsv", async () => {
      const { market } = contracts;
      await setupSellerAndProducts();
      await registerRoot();
      // enough for dsv=0 price, not for dsv price
      await fund(signers[2], price(0n));

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: 1 }],
            signers[0].address,
            0,
          ),
      ).to.be.revertedWithCustomError(market, "MarketBuyerInsufficientBalance");
    });
  });

  describe("Security fixes", () => {
    const BV = 100n * 1_000_000n;
    const SV = 50n * 1_000_000n;
    const price = (BV * 101n) / 100n + SV;

    const setupSeller = async (seller = signers[1]) => {
      const { market, marketToken, core, arc, marketAddress } = contracts;
      await mintArcForSigner(core, arc, parseEther("1"), seller.address);
      await arc.connect(seller).approve(marketAddress, parseEther("1"));
      await market.connect(seller).lockSellerArc();
      if ((await marketToken.mintOperator()) === zeroAddress)
        await marketToken.setMintOperator(marketAddress);
    };

    const registerRoot = async () => {
      const { market, usdt, marketAddress } = contracts;
      await usdt.approve(marketAddress, price);
      await market.purchaseProduct(
        [{ productId: 1, quantity: 1 }],
        zeroAddress,
        0,
      );
    };

    it("createProduct reverts on zero quantity", async () => {
      const { market } = contracts;
      await setupSeller();
      await expect(
        market.connect(signers[1]).createProduct(BV, SV, 0, 0, 0, "cid"),
      ).to.be.revertedWithCustomError(market, "MarketInvalidQuantity");
    });

    it("purchaseProduct reverts on zero quantity (no empty orders in Core)", async () => {
      const { market } = contracts;
      await setupSeller();
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n);
      await registerRoot();

      await expect(
        market.purchaseProduct([{ productId: 1, quantity: 0 }], zeroAddress, 0),
      ).to.be.revertedWithCustomError(market, "MarketInvalidQuantity");
      // also when mixed with a valid item
      await contracts.usdt.approve(await market.getAddress(), price);
      await expect(
        market.purchaseProduct(
          [
            { productId: 1, quantity: 1 },
            { productId: 1, quantity: 0 },
          ],
          zeroAddress,
          0,
        ),
      ).to.be.revertedWithCustomError(market, "MarketInvalidQuantity");
    });

    it("Re-entering purchaseProduct from onERC1155Received reverts", async () => {
      const { market, usdt, usdtAddress, marketAddress } = contracts;
      await setupSeller();
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n);
      await registerRoot();

      const attacker = await ethers.deployContract("MockReentrantBuyer", [
        marketAddress,
      ]);
      await usdt.transfer(await attacker.getAddress(), price * 2n);

      await expect(
        attacker.buy(usdtAddress, price * 2n, 1, signers[0].address),
      ).to.be.revertedWithCustomError(market, "ReentrancyGuardReentrantCall");
    });

    it("PurchaseCompleted emits the real tree parent for registered buyers", async () => {
      const { market, usdt, marketAddress } = contracts;
      await setupSeller();
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n);
      await registerRoot();

      await usdt.transfer(signers[2].address, price * 2n);
      await usdt.connect(signers[2]).approve(marketAddress, price * 2n);

      // unregistered: provided parent is the real parent
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 1, quantity: 1 }],
            signers[0].address,
            0,
          ),
      )
        .to.emit(market, "PurchaseCompleted")
        .withArgs(signers[2].address, signers[0].address, 0, anyValue, 1);

      // registered: a bogus parentAddress is replaced by the tree parent
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 1, quantity: 1 }],
            signers[5].address,
            0,
          ),
      )
        .to.emit(market, "PurchaseCompleted")
        .withArgs(signers[2].address, signers[0].address, 0, anyValue, 1);
    });

    it("Balance check is cumulative over the whole cart", async () => {
      const { market, usdt, marketAddress } = contracts;
      await setupSeller();
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n);
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n);
      await registerRoot();

      // enough for one item, not for two
      await usdt.transfer(signers[2].address, price + 1n);
      await usdt.connect(signers[2]).approve(marketAddress, price * 2n);

      await expect(
        market.connect(signers[2]).purchaseProduct(
          [
            { productId: 1, quantity: 1 },
            { productId: 2, quantity: 1 },
          ],
          signers[0].address,
          0,
        ),
      )
        .to.be.revertedWithCustomError(market, "MarketBuyerInsufficientBalance")
        .withArgs(price * 2n, price + 1n);
    });

    it("Rejects fee-on-transfer purchase tokens", async () => {
      const { arc, core, arcAddress, coreAddress } = contracts;
      const feeToken = await ethers.deployContract("MockFeeOnTransferToken", [
        signers[0].address,
        1_000_000n * 1_000_000n,
      ]);
      const token2 = await ethers.deployContract("DNMMintedProductV2");
      const market2 = await ethers.deployContract("DMarketV2", [
        await token2.getAddress(),
        await feeToken.getAddress(),
        arcAddress,
        coreAddress,
        contracts.irtPriceFeedAddress,
      ]);
      const market2Address = await market2.getAddress();
      await token2.setMintOperator(market2Address);

      await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
      await arc.connect(signers[1]).approve(market2Address, parseEther("1"));
      await market2.connect(signers[1]).lockSellerArc();
      await market2.connect(signers[1]).createProduct(BV, SV, 0, 0, 10, "cid");

      await feeToken.approve(market2Address, price);
      await expect(
        market2.purchaseProduct(
          [{ productId: 1, quantity: 1 }],
          zeroAddress,
          0,
        ),
      ).to.be.revertedWithCustomError(
        market2,
        "MarketUnsupportedPurchaseToken",
      );
    });
  });

  describe("IRT priced products", () => {
    const USDT = 0;
    const IRT = 1;
    const TOMAN_PER_USDT = 286_100n;
    // TomanPriceOracle price: USDT per 1 Toman, scaled by 1e18 (rounded down)
    const PRICE = parseEther("1") / TOMAN_PER_USDT;
    const HOUR = 3600;

    // Product values in whole Toman, equivalent to 100 / 50 / 10 USDT
    const BV_T = 100n * TOMAN_PER_USDT;
    const SV_T = 50n * TOMAN_PER_USDT;
    const DSV_T = 10n * TOMAN_PER_USDT;

    // Mirrors Market._toUsdt: ceil(toman * price / 1e12)
    const toUsdt = (toman: bigint, price = PRICE) =>
      (toman * price + 999_999_999_999n) / 1_000_000_000_000n;
    const unitPrice = (bv: bigint, sv: bigint, dsv: bigint) =>
      (bv * 101n) / 100n + sv + dsv;
    const irtUnitPrice = (price = PRICE) =>
      unitPrice(toUsdt(BV_T, price), toUsdt(SV_T, price), toUsdt(DSV_T, price));

    const BV = 100n * 1_000_000n;
    const SV = 50n * 1_000_000n;

    // signers[1] is the oracle operator, signers[0] its owner
    const setPrice = async (price: bigint) => {
      await contracts.irtPriceFeed.connect(signers[1]).setPrice(price);
    };

    const setupSeller = async () => {
      const { market, marketToken, core, arc, marketAddress } = contracts;
      await mintArcForSigner(core, arc, parseEther("1"), signers[1].address);
      await arc.connect(signers[1]).approve(marketAddress, parseEther("1"));
      await market.connect(signers[1]).lockSellerArc();
      await marketToken.setMintOperator(marketAddress);
    };

    // product 1: USDT, dsv 0 (used to register root)
    const registerRoot = async () => {
      const { market, usdt, marketAddress } = contracts;
      await mockCreateProductWithPrice(market, signers[1], BV, SV, 0n, USDT);
      await usdt.approve(marketAddress, unitPrice(BV, SV, 0n));
      await market.purchaseProduct(
        [{ productId: 1, quantity: 1 }],
        zeroAddress,
        0,
      );
    };

    const fund = async (buyer: (typeof signers)[number], amount: bigint) => {
      const { usdt, marketAddress } = contracts;
      await usdt.transfer(buyer.address, amount);
      await usdt.connect(buyer).approve(marketAddress, amount);
    };

    const systemBalance = async () => {
      const { usdt, coreAddress, fvAddress } = contracts;
      return (
        (await usdt.balanceOf(coreAddress)) +
        (await usdt.balanceOf(fvAddress)) +
        (await usdt.balanceOf("0x0000000000000000000000000000000000000010"))
      );
    };

    it("createProduct stores raw Toman values and emits priceType", async () => {
      const { market } = contracts;
      await setupSeller();

      await expect(
        market
          .connect(signers[1])
          .createProduct(BV_T, SV_T, DSV_T, IRT, 10, "cid"),
      )
        .to.emit(market, "ProductCreated")
        .withArgs(signers[1].address, 1, BV_T, SV_T, DSV_T, IRT, 10);

      const product = await market.products(1);
      expect(product.bv).to.equal(BV_T);
      expect(product.priceType).to.equal(IRT);
    });

    it("Purchase of IRT product charges and distributes USDT-converted values", async () => {
      const { market, usdt, marketAddress } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      await mockCreateProductWithPrice(
        market,
        signers[1],
        BV_T,
        SV_T,
        DSV_T,
        IRT,
      );

      const qty = 2n;
      const bvU = toUsdt(BV_T);
      const svU = toUsdt(SV_T);
      const dsvU = toUsdt(DSV_T);
      // rounding up: exactly 100 / 50 / 10 USDT despite the oracle price being rounded down
      expect(bvU).to.equal(BV);
      expect(svU).to.equal(SV);
      expect(dsvU).to.equal(10n * 1_000_000n);

      await fund(signers[2], irtUnitPrice() * qty);
      const sellerBefore = await usdt.balanceOf(signers[1].address);
      const parentBefore = await usdt.balanceOf(signers[0].address);
      const systemBefore = await systemBalance();

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: qty }],
            signers[0].address,
            0,
          ),
      )
        .to.emit(market, "DirectSellValuePaid")
        .withArgs(signers[2].address, signers[0].address, dsvU * qty);

      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
      expect(
        (await usdt.balanceOf(signers[1].address)) - sellerBefore,
      ).to.equal((svU - bvU / 100n) * qty);
      expect(
        (await usdt.balanceOf(signers[0].address)) - parentBefore,
      ).to.equal(dsvU * qty);
      expect((await systemBalance()) - systemBefore).to.equal(
        ((bvU * 101n) / 100n + bvU / 100n) * qty,
      );
      expect(await usdt.balanceOf(marketAddress)).to.equal(0);
    });

    it("Mixed cart: each product is converted according to its own priceType", async () => {
      const { market, usdt } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      // product 2: USDT 34/66, product 3: IRT ~100/50/10 USDT
      const bv2 = 34n * 1_000_000n;
      const sv2 = 66n * 1_000_000n;
      await mockCreateProductWithPrice(market, signers[1], bv2, sv2, 0n, USDT);
      await mockCreateProductWithPrice(
        market,
        signers[1],
        BV_T,
        SV_T,
        DSV_T,
        IRT,
      );

      await fund(signers[2], unitPrice(bv2, sv2, 0n) + irtUnitPrice() * 3n);

      await expect(
        market.connect(signers[2]).purchaseProduct(
          [
            { productId: 2, quantity: 1 },
            { productId: 3, quantity: 3 },
          ],
          signers[0].address,
          0,
        ),
      )
        .to.emit(market, "DirectSellValuePaid")
        .withArgs(signers[2].address, signers[0].address, toUsdt(DSV_T) * 3n);
      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
    });

    it("Uses the price at purchase time, not at creation time", async () => {
      const { market, usdt } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, 0n, IRT);

      // Toman halves in value; operator must wait MIN_UPDATE_INTERVAL (8h)
      await networkHelpers.time.increase(8 * HOUR);
      const newPrice = PRICE / 2n;
      await setPrice(newPrice);

      // quantity 3 so the new buyer still meets Core's min BV (100 USDT)
      const qty = 3n;
      const bvU = toUsdt(BV_T, newPrice);
      const expected = unitPrice(bvU, toUsdt(SV_T, newPrice), 0n) * qty;
      await fund(signers[2], expected);
      const before = await usdt.balanceOf(signers[2].address);
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 2, quantity: qty }],
          signers[0].address,
          0,
        );
      expect(before - (await usdt.balanceOf(signers[2].address))).to.equal(
        expected,
      );
      // about half of the original price
      expect(bvU * 2n).to.be.closeTo(BV, 2n);
    });

    it("Owner correction applies immediately", async () => {
      const { market, usdt, irtPriceFeed } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, 0n, IRT);

      // operator cannot update again within 8h, owner can
      await expect(setPrice(PRICE / 2n)).to.be.revertedWithCustomError(
        irtPriceFeed,
        "UpdateTooSoon",
      );
      const corrected = PRICE * 2n;
      await irtPriceFeed.correctPrice(corrected);

      const expected = unitPrice(
        toUsdt(BV_T, corrected),
        toUsdt(SV_T, corrected),
        0n,
      );
      await fund(signers[2], expected);
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 2, quantity: 1 }],
          signers[0].address,
          0,
        );
      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
    });

    it("IRT purchase reverts when no price was ever set", async () => {
      const { market, irtPriceFeed } = contracts;
      await setupSeller();
      await registerRoot();
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, 0n, IRT);
      await fund(signers[2], irtUnitPrice());

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: 1 }],
            signers[0].address,
            0,
          ),
      ).to.be.revertedWithCustomError(irtPriceFeed, "NoPrice");
    });

    it("IRT purchase reverts when the price is stale (> 72h)", async () => {
      const { market, usdt, irtPriceFeed, marketAddress } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, 0n, IRT);
      await fund(signers[2], irtUnitPrice() * 2n);

      await networkHelpers.time.increase(72 * HOUR + 1);
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: 1 }],
            signers[0].address,
            0,
          ),
      ).to.be.revertedWithCustomError(irtPriceFeed, "StalePrice");

      // USDT products keep working with a stale oracle
      await usdt
        .connect(signers[2])
        .approve(marketAddress, unitPrice(BV, SV, 0n));
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 1, quantity: 1 }],
            signers[0].address,
            0,
          ),
      ).to.emit(market, "PurchaseCompleted");
    });

    it("createProduct requires sv * 100 >= bv exactly", async () => {
      const { market } = contracts;
      await setupSeller();
      // sv == floor(bv / 100) but bv not a multiple of 100: previously accepted,
      // then getSellerShare underflowed on every IRT purchase
      await expect(
        market
          .connect(signers[1])
          .createProduct(BV_T + 50n, SV_T / 50n, 0, IRT, 10, "cid"),
      ).to.be.revertedWith("SV Should be greater than 1 percent of BV.");
      await expect(
        market
          .connect(signers[1])
          .createProduct(BV + 50n, BV / 100n, 0, USDT, 10, "cid"),
      ).to.be.revertedWith("SV Should be greater than 1 percent of BV.");
    });

    it("IRT product with sv exactly 1% of bv is purchasable", async () => {
      const { market, usdt } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      // sv = bv / 100 exactly (seller share is 0)
      await mockCreateProductWithPrice(
        market,
        signers[1],
        BV_T,
        BV_T / 100n,
        0n,
        IRT,
      );

      const bvU = toUsdt(BV_T);
      const svU = toUsdt(BV_T / 100n);
      const qty = 2n;
      const expected = unitPrice(bvU, svU, 0n) * qty;
      await fund(signers[2], expected);
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 2, quantity: qty }],
          signers[0].address,
          0,
        );
      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
    });

    it("ProductPurchased emits per-unit USDT values and total paid", async () => {
      const { market } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, DSV_T, IRT);

      const qty = 2n;
      await fund(signers[2], irtUnitPrice() * qty);
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: qty }],
            signers[0].address,
            0,
          ),
      )
        .to.emit(market, "ProductPurchased")
        .withArgs(
          signers[2].address,
          2,
          qty,
          toUsdt(BV_T),
          toUsdt(SV_T),
          toUsdt(DSV_T),
          irtUnitPrice() * qty,
        );

      // USDT product: values emitted unchanged
      await contracts.usdt.approve(await market.getAddress(), unitPrice(BV, SV, 0n));
      await expect(
        market.purchaseProduct(
          [{ productId: 1, quantity: 1 }],
          zeroAddress,
          0,
        ),
      )
        .to.emit(market, "ProductPurchased")
        .withArgs(signers[0].address, 1, 1, BV, SV, 0, unitPrice(BV, SV, 0n));
    });

    it("Exact allowance protects the buyer from an oracle price increase", async () => {
      const { market, usdt, irtPriceFeed, marketAddress } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, 0n, IRT);

      // app approves exactly the quoted total; buyer holds more than that
      const quoted = unitPrice(toUsdt(BV_T), toUsdt(SV_T), 0n);
      await usdt.transfer(signers[2].address, quoted * 2n);
      await usdt.connect(signers[2]).approve(marketAddress, quoted);

      // owner corrects the price upward before the buyer's tx lands
      await irtPriceFeed.correctPrice(PRICE + PRICE / 10n);

      await expect(
        market
          .connect(signers[2])
          .purchaseProduct([{ productId: 2, quantity: 1 }], signers[0].address, 0),
      ).to.be.revertedWithCustomError(usdt, "ERC20InsufficientAllowance");
      expect(await usdt.balanceOf(signers[2].address)).to.equal(quoted * 2n);
    });

    it("New buyer can buy a single IRT product worth exactly Core's min BV", async () => {
      const { market, core, usdt } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      // 100 USDT in Toman; with floor rounding this was 99.999999 USDT < minBv
      await mockCreateProductWithPrice(market, signers[1], BV_T, SV_T, 0n, IRT);

      const total = unitPrice(BV, SV, 0n);
      await fund(signers[2], total);
      await expect(
        market
          .connect(signers[2])
          .purchaseProduct(
            [{ productId: 2, quantity: 1 }],
            signers[0].address,
            0,
          ),
      ).to.emit(core, "OrderCreated");
      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
    });

    it("Rounding up never underflows the seller share (sv exactly 1% of bv, odd values)", async () => {
      const { market, usdt } = contracts;
      await setupSeller();
      await registerRoot();
      await setPrice(PRICE);
      // bv not a round number, sv the minimum allowed (sv * 100 >= bv)
      const bvT = BV_T + 99n;
      const svT = (bvT + 99n) / 100n;
      await mockCreateProductWithPrice(market, signers[1], bvT, svT, 0n, IRT);

      const bvU = toUsdt(bvT);
      const svU = toUsdt(svT);
      expect(svU).to.be.greaterThanOrEqual(bvU / 100n);
      const qty = 2n;
      const total = unitPrice(bvU, svU, 0n) * qty;
      await fund(signers[2], total);
      await market
        .connect(signers[2])
        .purchaseProduct(
          [{ productId: 2, quantity: qty }],
          signers[0].address,
          0,
        );
      expect(await usdt.balanceOf(signers[2].address)).to.equal(0);
    });

    it("Market addresses are immutable and exposed", async () => {
      const { market, marketTokenAddress, usdtAddress, arcAddress, coreAddress, irtPriceFeedAddress } =
        contracts;
      expect(await market.marketTokenAddress()).to.equal(marketTokenAddress);
      expect(await market.purchaseTokenAddress()).to.equal(usdtAddress);
      expect(await market.arcAddress()).to.equal(arcAddress);
      expect(await market.coreAddress()).to.equal(coreAddress);
      expect(await market.irtUsdtpriceFeedAddress()).to.equal(irtPriceFeedAddress);
    });
  });
});
