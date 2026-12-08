import {
  USDT_BEP20_CONTRACT,
  USDT_TRC20_CONTRACT,
  type CryptoNetworkId,
} from "../../shared/crypto-payments";

export type ChainVerdict = {
  status: "matched" | "pending" | "mismatch" | "unavailable";
  detail: string;
  /** On-chain USDT amount in 6-decimal micro-units, when it could be read. */
  receivedMicro?: number | null;
  /** Transfer time in milliseconds, when the explorer provided one. */
  paidAtMs?: number | null;
};

/** Accept a tiny shortfall (0.5 % or 0.01 USDT, whichever is larger). A larger payment is fine. */
export function usdtReceivedCovers(receivedMicro: number, expectedMicro: number): boolean {
  if (!Number.isInteger(receivedMicro) || !Number.isInteger(expectedMicro) || expectedMicro < 1) return false;
  const tolerance = Math.max(10_000, Math.floor(expectedMicro * 5 / 1000));
  return receivedMicro + tolerance >= expectedMicro;
}

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TRON_MIN_CONFIRMATIONS = 19;
const BSC_MIN_CONFIRMATIONS = 12;

function unavailable(detail: string): ChainVerdict {
  return { status: "unavailable", detail };
}

function mismatch(detail: string): ChainVerdict {
  return { status: "mismatch", detail };
}

function matched(detail: string, extra: Partial<ChainVerdict> = {}): ChainVerdict {
  return { status: "matched", detail, ...extra };
}

function pending(detail: string, extra: Partial<ChainVerdict> = {}): ChainVerdict {
  return { status: "pending", detail, ...extra };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

function hexToBigInt(value: string): bigint | null {
  if (!/^0x[0-9a-fA-F]+$/.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}

/** Reads a Tronscan transaction-info payload. USDT TRC20 uses 6 decimals. */
export function readTronUsdtTransfer(body: unknown, expectedTo: string, expectedMicro: number): ChainVerdict {
  const root = asRecord(body);
  if (!root) return unavailable("La réponse de l’explorateur TRON est illisible.");
  const transfers = Array.isArray(root.trc20TransferInfo) ? root.trc20TransferInfo
    : Array.isArray(root.tokenTransferInfo) ? root.tokenTransferInfo : [];
  const success = root.contractRet === "SUCCESS" || root.contract_ret === "SUCCESS" || root.confirmed === true;
  if (root.contractRet && root.contractRet !== "SUCCESS") return mismatch("La transaction TRON n’a pas réussi.");
  const hit = transfers.map(asRecord).find((row) => {
    if (!row) return false;
    const contract = String(row.contract_address ?? row.contractAddress ?? "");
    const symbol = String(row.symbol ?? row.tokenAbbr ?? "").toUpperCase();
    return contract === USDT_TRC20_CONTRACT || symbol === "USDT";
  });
  if (!hit) {
    const seen = Boolean(root.hash || root.contractRet || root.contract_ret || root.block || root.confirmed === true);
    if (!seen) return pending("Le TxID n’est pas encore visible sur TRON. Nouvelle vérification automatique en cours.");
    return mismatch("Aucun transfert USDT TRC20 n’a été lu. Vérifiez le TxID sur Tronscan.");
  }
  const contract = String(hit.contract_address ?? hit.contractAddress ?? "");
  if (contract && contract !== USDT_TRC20_CONTRACT) return mismatch("Le jeton n’est pas l’USDT officiel du réseau TRON (TRC20).");
  const to = String(hit.to_address ?? hit.toAddress ?? "");
  if (to !== expectedTo) return mismatch("Le destinataire USDT ne correspond pas à l’adresse TRC20 affichée.");
  const raw = String(hit.amount_str ?? hit.quant ?? hit.amount ?? "");
  let micro: number | null = null;
  if (/^\d+$/.test(raw)) {
    const value = BigInt(raw);
    const decimals = Number(hit.decimals ?? 6);
    const scale = 10n ** BigInt(Number.isInteger(decimals) && decimals >= 6 ? decimals - 6 : 0);
    const normalized = decimals >= 6 ? value / scale : value * (10n ** BigInt(6 - decimals));
    if (normalized <= BigInt(Number.MAX_SAFE_INTEGER)) micro = Number(normalized);
  }
  if (micro === null || !usdtReceivedCovers(micro, expectedMicro)) return mismatch("Le montant USDT reçu est inférieur au montant demandé.");
  const paidAtMs = Number(root.timestamp);
  const extra = { receivedMicro: micro, paidAtMs: Number.isFinite(paidAtMs) && paidAtMs > 0 ? paidAtMs : null };
  const confirmations = Number(root.confirmations ?? 0);
  const confirmed = root.confirmed === true || (Number.isFinite(confirmations) && confirmations >= TRON_MIN_CONFIRMATIONS);
  if (!confirmed || !success) {
    const seen = Number.isFinite(confirmations) && confirmations > 0 ? `${confirmations}/${TRON_MIN_CONFIRMATIONS}` : `0/${TRON_MIN_CONFIRMATIONS}`;
    return pending(`Transfert USDT correct, confirmations ${seen}. Nouvelle vérification automatique en cours.`, extra);
  }
  return matched("Transfert USDT TRC20 confirmé : bon destinataire et montant suffisant.", extra);
}

/** Reads an eth_getTransactionReceipt plus the current block. BSC-USD uses 18 decimals. */
export function readBscUsdtTransfer(receipt: unknown, latestBlockHex: string, expectedTo: string, expectedMicro: number): ChainVerdict {
  const root = asRecord(receipt);
  if (!root) return pending("La transaction BEP20 n’est pas encore visible. Nouvelle vérification automatique en cours.");
  if (root.status !== "0x1") return mismatch("La transaction BNB Smart Chain a échoué.");
  const logs = Array.isArray(root.logs) ? root.logs : [];
  const expected = expectedTo.toLowerCase();
  const hit = logs.map(asRecord).find((log) => {
    if (!log) return false;
    const address = String(log.address ?? "").toLowerCase();
    const topics = Array.isArray(log.topics) ? log.topics.map(String) : [];
    return address === USDT_BEP20_CONTRACT && topics[0]?.toLowerCase() === TRANSFER_TOPIC;
  });
  if (!hit) return mismatch("Aucun transfert du contrat USDT BEP20 n’est présent dans cette transaction.");
  const topics = Array.isArray(hit.topics) ? hit.topics.map(String) : [];
  const toTopic = topics[2] ?? "";
  const to = `0x${toTopic.slice(-40)}`.toLowerCase();
  if (to !== expected) return mismatch("Le destinataire USDT ne correspond pas à l’adresse BEP20 affichée.");
  const raw = hexToBigInt(String(hit.data ?? ""));
  if (raw === null) return unavailable("Le montant USDT BEP20 n’a pas pu être lu.");
  const micro = raw / (10n ** 12n);
  const received = Number(micro);
  if (micro * (10n ** 12n) !== raw || !Number.isSafeInteger(received) || !usdtReceivedCovers(received, expectedMicro)) {
    return mismatch("Le montant USDT reçu est inférieur au montant demandé.");
  }
  const block = hexToBigInt(String(root.blockNumber ?? ""));
  const latest = hexToBigInt(latestBlockHex);
  if (block === null || latest === null) return unavailable("Les confirmations BEP20 n’ont pas pu être lues.");
  const confirmations = Number(latest - block + 1n);
  const extra = { receivedMicro: received };
  if (confirmations < BSC_MIN_CONFIRMATIONS) {
    return pending(`Transfert USDT correct, confirmations ${confirmations}/${BSC_MIN_CONFIRMATIONS}. Nouvelle vérification automatique en cours.`, extra);
  }
  return matched("Transfert USDT BEP20 confirmé : bon destinataire et montant suffisant.", extra);
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try { return JSON.parse(text) as unknown; } catch { return null; }
}

/** A transfer may start up to two hours before the in-app request. Older hashes are refused. */
export const CRYPTO_TX_GRACE_BEFORE_REQUEST_MS = 2 * 60 * 60 * 1000;
export const CRYPTO_CONFIRMATION_WAIT_MS = 2 * 60 * 60 * 1000;

export function cryptoPaidAtIsAcceptable(paidAtMs: number | null | undefined, requestCreatedAt: Date, now = new Date()): boolean {
  if (paidAtMs == null || !Number.isFinite(paidAtMs)) return false;
  if (paidAtMs < requestCreatedAt.getTime() - CRYPTO_TX_GRACE_BEFORE_REQUEST_MS) return false;
  if (paidAtMs > now.getTime() + 15 * 60 * 1000) return false;
  return true;
}

export async function inspectUsdtTransfer(input: {
  network: CryptoNetworkId;
  txId: string;
  expectedAddress: string;
  expectedMicro: number;
  fetchImpl?: typeof fetch;
}): Promise<ChainVerdict> {
  if (input.network === "binance_pay") {
    return unavailable("Binance Pay ne s’interroge pas sans clé marchande. L’Admin vérifie le paiement dans Binance.");
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    if (input.network === "trc20") {
      const response = await fetchImpl(`https://apilist.tronscanapi.com/api/transaction-info?hash=${encodeURIComponent(input.txId)}`, {
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return unavailable(`Tronscan a répondu HTTP ${response.status}. Vérifiez le TxID manuellement.`);
      }
      return readTronUsdtTransfer(await readJson(response), input.expectedAddress, input.expectedMicro);
    }
    const rpc = async (method: string, params: unknown[]) => {
      const response = await fetchImpl("https://bsc-dataseed.binance.org/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`HTTP ${response.status}`);
      }
      const body = asRecord(await readJson(response));
      return body?.result;
    };
    const receipt = await rpc("eth_getTransactionReceipt", [input.txId]);
    const latest = await rpc("eth_blockNumber", []);
    if (typeof latest !== "string") return unavailable("Le dernier bloc BNB Smart Chain n’a pas pu être lu.");
    const verdict = readBscUsdtTransfer(receipt, latest, input.expectedAddress, input.expectedMicro);
    const blockNumber = asRecord(receipt)?.blockNumber;
    if ((verdict.status === "matched" || verdict.status === "pending") && typeof blockNumber === "string") {
      const block = asRecord(await rpc("eth_getBlockByNumber", [blockNumber, false]));
      const stamp = typeof block?.timestamp === "string" ? hexToBigInt(block.timestamp) : null;
      if (stamp) verdict.paidAtMs = Number(stamp) * 1000;
    }
    return verdict;
  } catch {
    return unavailable("L’explorateur public est injoignable. L’Admin peut vérifier le TxID manuellement.");
  }
}
