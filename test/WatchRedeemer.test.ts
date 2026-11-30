import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { keccak256, parseEther, toHex, parseSignature, getAddress } from "viem";

const PACKAGE = 1n;
const PRICE = parseEther("25");

async function setup() {
  const { viem, networkHelpers } = await network.connect();
  const [owner, user, treasury, other] = await viem.getWalletClients();
  const token = await viem.deployContract("AfterbellToken", [owner.account.address, parseEther("1000000"), true]);
  const redeemer = await viem.deployContract("WatchRedeemer", [owner.account.address, token.address, treasury.account.address]);
  await redeemer.write.setPackagePrice([PACKAGE, PRICE]);
  await token.write.transfer([user.account.address, parseEther("100")]);
  const publicClient = await viem.getPublicClient();
  const now = BigInt((await publicClient.getBlock()).timestamp);
  return { viem, networkHelpers, owner, user, treasury, other, token, redeemer, publicClient, now };
}

describe("WatchRedeemer", () => {
  it("accepts an approved payment exactly once and emits WatchPaid", async () => {
    const { viem, user, treasury, token, redeemer, publicClient, now } = await setup();
    const orderId = keccak256(toHex("order-1"));
    const asUserToken = await viem.getContractAt("AfterbellToken", token.address, { client: { wallet: user } });
    const asUser = await viem.getContractAt("WatchRedeemer", redeemer.address, { client: { wallet: user } });
    await asUserToken.write.approve([redeemer.address, PRICE]);
    const hash = await asUser.write.redeem([orderId, PACKAGE, PRICE, now + 600n]);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    const events = (await redeemer.getEvents.WatchPaid()) as unknown as { args: { orderId: string; payer: `0x${string}`; amount: bigint } }[];
    assert.equal(events.length, 1);
    assert.equal(events[0].args.orderId, orderId);
    assert.equal(getAddress(events[0].args.payer), getAddress(user.account.address));
    assert.equal(events[0].args.amount, PRICE);
    assert.equal(await token.read.balanceOf([treasury.account.address]), PRICE);
    assert.equal(await redeemer.read.isPaid([orderId, user.account.address]), true);
    await asUserToken.write.approve([redeemer.address, PRICE]);
    await viem.assertions.revertWithCustomError(asUser.write.redeem([orderId, PACKAGE, PRICE, now + 600n]), redeemer, "OrderAlreadyPaid");
  });

  it("supports single-transaction permit payments", async () => {
    const { viem, user, treasury, token, redeemer, publicClient, now } = await setup();
    const orderId = keccak256(toHex("order-permit"));
    const nonce = (await token.read.nonces([user.account.address])) as bigint;
    const chainId = await publicClient.getChainId();
    const deadline = now + 600n;
    const sig = await user.signTypedData({
      domain: { name: "AFTERBELL", version: "1", chainId, verifyingContract: token.address },
      types: { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
      primaryType: "Permit",
      message: { owner: user.account.address, spender: redeemer.address, value: PRICE, nonce, deadline },
    });
    const { v, r, s } = parseSignature(sig);
    const asUser = await viem.getContractAt("WatchRedeemer", redeemer.address, { client: { wallet: user } });
    const hash = await asUser.write.redeemWithPermit([orderId, PACKAGE, PRICE, deadline, deadline, Number(v), r, s]);
    assert.equal((await publicClient.waitForTransactionReceipt({ hash })).status, "success");
    assert.equal(await token.read.balanceOf([treasury.account.address]), PRICE);
    assert.equal(await token.read.allowance([user.account.address, redeemer.address]), 0n);
  });

  it("rejects expired orders, wrong amounts and unpriced packages", async () => {
    const { viem, user, token, redeemer, now, networkHelpers } = await setup();
    const asUserToken = await viem.getContractAt("AfterbellToken", token.address, { client: { wallet: user } });
    const asUser = await viem.getContractAt("WatchRedeemer", redeemer.address, { client: { wallet: user } });
    await asUserToken.write.approve([redeemer.address, parseEther("100")]);
    await viem.assertions.revertWithCustomError(asUser.write.redeem([keccak256(toHex("x")), PACKAGE, PRICE - 1n, now + 600n]), redeemer, "PriceMismatch");
    await viem.assertions.revertWithCustomError(asUser.write.redeem([keccak256(toHex("y")), 99n, PRICE, now + 600n]), redeemer, "PackageUnavailable");
    await networkHelpers.time.increase(1200);
    await viem.assertions.revertWithCustomError(asUser.write.redeem([keccak256(toHex("z")), PACKAGE, PRICE, now + 600n]), redeemer, "OrderExpired");
  });

  it("a third party paying someone else's orderId cannot block the real payer", async () => {
    const { viem, user, other, token, redeemer, now } = await setup();
    const orderId = keccak256(toHex("order-grief"));
    await token.write.transfer([other.account.address, PRICE]);
    for (const w of [other, user]) {
      const t = await viem.getContractAt("AfterbellToken", token.address, { client: { wallet: w } });
      const r = await viem.getContractAt("WatchRedeemer", redeemer.address, { client: { wallet: w } });
      await t.write.approve([redeemer.address, PRICE]);
      await r.write.redeem([orderId, PACKAGE, PRICE, now + 600n]);
    }
    assert.equal(await redeemer.read.isPaid([orderId, user.account.address]), true);
    assert.equal(await redeemer.read.isPaid([orderId, other.account.address]), true);
  });

  it("restricts pricing, treasury and issuance to the owner", async () => {
    const { viem, other, token, redeemer } = await setup();
    const asOther = await viem.getContractAt("WatchRedeemer", redeemer.address, { client: { wallet: other } });
    const asOtherToken = await viem.getContractAt("AfterbellToken", token.address, { client: { wallet: other } });
    await viem.assertions.revertWithCustomError(asOther.write.setPackagePrice([PACKAGE, 1n]), redeemer, "OwnableUnauthorizedAccount");
    await viem.assertions.revertWithCustomError(asOther.write.setTreasury([other.account.address]), redeemer, "OwnableUnauthorizedAccount");
    await viem.assertions.revertWithCustomError(asOtherToken.write.mint([other.account.address, 1n]), token, "OwnableUnauthorizedAccount");
  });

  it("faucet enforces cooldown and can be retired permanently", async () => {
    const { viem, other, token, networkHelpers } = await setup();
    const asOther = await viem.getContractAt("AfterbellToken", token.address, { client: { wallet: other } });
    await asOther.write.claimTestTokens();
    assert.equal(await token.read.balanceOf([other.account.address]), parseEther("100"));
    await viem.assertions.revertWithCustomError(asOther.write.claimTestTokens(), token, "FaucetCooldown");
    await networkHelpers.time.increase(86_401);
    await asOther.write.claimTestTokens();
    await token.write.retireFaucet();
    await viem.assertions.revertWithCustomError(asOther.write.claimTestTokens(), token, "FaucetDisabled");
    await viem.assertions.revertWithCustomError(token.write.setFaucetEnabled([true]), token, "FaucetDisabled");
  });
});
