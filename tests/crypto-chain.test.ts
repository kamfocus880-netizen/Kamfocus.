import { describe, expect, it } from "vitest";
import { readBscUsdtTransfer, readTronUsdtTransfer, usdtReceivedCovers } from "../server/services/crypto-chain";
import { USDT_BEP20_CONTRACT, USDT_TRC20_CONTRACT } from "../shared/crypto-payments";

const address = "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb";
const bep20 = "0x" + "ab".repeat(20);

describe("lecture publique des transferts USDT", () => {
  it("reconnaît un transfert TRC20 au bon destinataire et au bon montant", () => {
    const verdict = readTronUsdtTransfer({
      contractRet: "SUCCESS",
      confirmed: true,
      trc20TransferInfo: [{
        symbol: "USDT",
        contract_address: USDT_TRC20_CONTRACT,
        to_address: address,
        amount_str: "1000000",
        decimals: 6,
      }],
    }, address, 1_000_000);
    expect(verdict.status).toBe("matched");
  });

  it("signale un destinataire TRC20 différent sans appeler de service payant", () => {
    const verdict = readTronUsdtTransfer({
      contractRet: "SUCCESS",
      confirmed: true,
      trc20TransferInfo: [{
        contract_address: USDT_TRC20_CONTRACT,
        to_address: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
        amount_str: "1000000",
      }],
    }, address, 1_000_000);
    expect(verdict.status).toBe("mismatch");
  });

  it("reconnaît un transfert BEP20 et refuse un montant différent", () => {
    const topicTo = "0x" + "0".repeat(24) + bep20.slice(2);
    const receipt = {
      status: "0x1",
      blockNumber: "0x10",
      logs: [{
        address: USDT_BEP20_CONTRACT,
        topics: [
          "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
          "0x" + "11".repeat(32),
          topicTo,
        ],
        data: "0x" + (10n ** 18n).toString(16),
      }],
    };
    expect(readBscUsdtTransfer(receipt, "0x20", bep20, 1_000_000).status).toBe("matched");
    expect(readBscUsdtTransfer(receipt, "0x20", bep20, 2_000_000).status).toBe("mismatch");
    expect(readBscUsdtTransfer(receipt, "0x11", bep20, 1_000_000).status).toBe("pending");
    expect(usdtReceivedCovers(990_000, 1_000_000)).toBe(true);
    expect(usdtReceivedCovers(900_000, 1_000_000)).toBe(false);
  });
});
