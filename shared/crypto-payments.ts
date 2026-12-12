import { z } from "zod";

export const CRYPTO_RECEIVING_ADDRESS = "0xC413E737A475B5Eb6f29afeFb5bE134bA15d68a5";
export const CRYPTO_TOKEN_NAME = "Binance-Peg BSC-USD";
export const CRYPTO_TOKEN_DISPLAY = "Binance-Peg BSC-USD (souvent affiché USDT)";
export const CRYPTO_NETWORK = "BNB Smart Chain (BEP20)";
export const CRYPTO_TOKEN_CONTRACT = "0x55d398326f99059ff775485246999027B3197955";
/** 1 credit = 1 FCFA: BCEAO rate of 3 Dec 2026 is 605.85 FCFA per USD, rounded to 606 credits per 1 BSC-USD. */
export const CRYPTO_CREDITS_PER_TOKEN = 606;
export const CRYPTO_AMOUNT_SCALE = 1_000_000;
export const CRYPTO_MAX_CREDITS = 1_000_000;
/** Manual crypto top-up bounds, aligned with Mobile Money (350 – 500 000 credits = FCFA); CRYPTO_MAX_CREDITS stays the hard schema ceiling. */
export const CRYPTO_MIN_CREDITS = 350;
export const CRYPTO_MAX_TOPUP_CREDITS = 500_000;
export const CRYPTO_MIN_AMOUNT_MICRO = Math.ceil(CRYPTO_AMOUNT_SCALE / CRYPTO_CREDITS_PER_TOKEN);
export const CRYPTO_MAX_AMOUNT_MICRO = Math.floor((CRYPTO_MAX_CREDITS * CRYPTO_AMOUNT_SCALE) / CRYPTO_CREDITS_PER_TOKEN);
export const CRYPTO_PROOF_MAX_BYTES = 6 * 1024 * 1024;
export const CRYPTO_PROOF_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const CRYPTO_TX_EXPLORER_URL = "https://bscscan.com/tx/";
export const CRYPTO_TOKEN_EXPLORER_URL = `https://bscscan.com/token/${CRYPTO_TOKEN_CONTRACT}`;

export const cryptoAmountMicroUnitsSchema = z.number().int().min(CRYPTO_MIN_AMOUNT_MICRO).max(CRYPTO_MAX_AMOUNT_MICRO);
export const cryptoQuotedCreditsSchema = z.number().int().min(1).max(CRYPTO_MAX_CREDITS);
export const cryptoTxHashSchema = z.string().trim().regex(/^0x[a-fA-F0-9]{64}$/).transform(value => value.toLowerCase());
export const cryptoContentTypeSchema = z.enum(CRYPTO_PROOF_CONTENT_TYPES);
export const CRYPTO_REQUEST_STATUSES = ["initiated", "submitted", "approved", "rejected"] as const;
export type CryptoRequestStatus = typeof CRYPTO_REQUEST_STATUSES[number];
export const cryptoStatusLabel: Record<CryptoRequestStatus, string> = {
  initiated: "Demande en attente de preuve",
  submitted: "Demande à vérifier",
  approved: "Crédits ajoutés",
  rejected: "Demande refusée",
};

/** Parse a decimal amount without floating-point arithmetic; commas are accepted as decimal separators. */
export function parseCryptoAmount(text: string): number {
  const match = /^(\d{1,4})(?:[.,](\d{1,6}))?$/.exec(text.trim());
  if (!match) throw new Error("Montant invalide. Saisissez au plus 6 décimales.");
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? "").padEnd(6, "0"));
  const microUnits = whole * CRYPTO_AMOUNT_SCALE + fraction;
  return cryptoAmountMicroUnitsSchema.parse(microUnits);
}

export function cryptoCreditsForAmount(amountMicroUnits: number, rateFcfaPerUsdt: number = CRYPTO_CREDITS_PER_TOKEN): number {
  const amount = cryptoAmountMicroUnitsSchema.parse(amountMicroUnits);
  const rate = usdtFcfaRateSchema.parse(rateFcfaPerUsdt);
  return Math.floor((amount * rate) / CRYPTO_AMOUNT_SCALE);
}

export const CRYPTO_NETWORK_IDS = ["trc20", "bep20", "binance_pay"] as const;
export type CryptoNetworkId = (typeof CRYPTO_NETWORK_IDS)[number];

export const USDT_TRC20_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
export const USDT_BEP20_CONTRACT = "0x55d398326f99059ff775485246999027b3197955";

export const cryptoNetworkLabel: Record<CryptoNetworkId, string> = {
  trc20: "USDT · TRON (TRC20)",
  bep20: "USDT · BNB Smart Chain (BEP20)",
  binance_pay: "Binance Pay",
};

export const cryptoNetworkWarning: Record<CryptoNetworkId, string> = {
  trc20: "Envoyez uniquement des USDT sur le réseau TRON (TRC20). Un envoi BEP20, ERC20 ou par une autre chaîne sera perdu.",
  bep20: "Envoyez uniquement des USDT sur BNB Smart Chain (BEP20). Un envoi TRC20, ERC20 ou par une autre chaîne sera perdu.",
  binance_pay: "Payez avec Binance Pay vers l’identifiant affiché. Ce paiement n’est pas vérifié sur la blockchain : l’Admin le confirme. Un transfert on-chain vers cet identifiant n’est pas un paiement Binance Pay.",
};

const TRC20_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const BEP20_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const BINANCE_PAY_ID = /^[A-Za-z0-9]{6,32}$/;
export const usdtFcfaRateSchema = z.number().int().min(1).max(1_000_000);

export function normalizeUsdtFcfaRate(value: string | number | null | undefined, fallback = CRYPTO_CREDITS_PER_TOKEN): number {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  const result = usdtFcfaRateSchema.safeParse(parsed);
  return result.success ? result.data : fallback;
}

export function normalizeCryptoAddress(network: CryptoNetworkId, value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (network === "trc20") return TRC20_ADDRESS.test(raw) ? raw : null;
  if (network === "bep20") return BEP20_ADDRESS.test(raw) ? raw.toLowerCase() : null;
  return BINANCE_PAY_ID.test(raw) ? raw : null;
}

export type CryptoDepositNetwork = {
  id: CryptoNetworkId;
  label: string;
  warning: string;
  address: string;
  explorerTx: string | null;
};

export function configuredCryptoNetworks(input: {
  trc20?: string | null;
  bep20?: string | null;
  binancePayId?: string | null;
}): CryptoDepositNetwork[] {
  const networks: CryptoDepositNetwork[] = [];
  const trc20 = normalizeCryptoAddress("trc20", input.trc20);
  const bep20 = normalizeCryptoAddress("bep20", input.bep20);
  const binancePayId = normalizeCryptoAddress("binance_pay", input.binancePayId);
  if (trc20) networks.push({ id: "trc20", label: cryptoNetworkLabel.trc20, warning: cryptoNetworkWarning.trc20, address: trc20, explorerTx: "https://tronscan.org/#/transaction/" });
  if (bep20) networks.push({ id: "bep20", label: cryptoNetworkLabel.bep20, warning: cryptoNetworkWarning.bep20, address: bep20, explorerTx: "https://bscscan.com/tx/" });
  if (binancePayId) networks.push({ id: "binance_pay", label: cryptoNetworkLabel.binance_pay, warning: cryptoNetworkWarning.binance_pay, address: binancePayId, explorerTx: null });
  return networks;
}

export function cryptoConfigReason(networks: CryptoDepositNetwork[]): string | null {
  if (networks.length) return null;
  return "KAM_FOCUS_USDT_TRC20_ADDRESS, KAM_FOCUS_USDT_BEP20_ADDRESS et KAM_FOCUS_BINANCE_PAY_ID absents ou invalides : le paiement crypto est masqué. Indiquez au moins une adresse de réception USDT ou un identifiant Binance Pay. Ne mettez jamais de clé privée.";
}

/** USDT amount (6 decimals) to cover an exact credit pack at the given FCFA-per-USDT rate. */
export function usdtMicroForCredits(credits: number, rateFcfaPerUsdt: number = CRYPTO_CREDITS_PER_TOKEN): number {
  const rate = usdtFcfaRateSchema.parse(rateFcfaPerUsdt);
  if (!Number.isInteger(credits) || credits < 1 || credits > CRYPTO_MAX_CREDITS) {
    throw new Error("Nombre de crédits invalide.");
  }
  return Math.ceil((credits * CRYPTO_AMOUNT_SCALE) / rate);
}

export function parseCryptoTxId(network: CryptoNetworkId, value: string): string {
  const raw = value.trim();
  if (network === "bep20") return cryptoTxHashSchema.parse(raw);
  if (network === "trc20") {
    if (!/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error("TxID TRON invalide.");
    return raw.toLowerCase();
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{5,79}$/.test(raw)) throw new Error("Identifiant Binance Pay invalide.");
  return raw;
}

export function formatCryptoAmount(amountMicroUnits: number): string {
  if (!Number.isInteger(amountMicroUnits) || amountMicroUnits < 0 || amountMicroUnits > Number.MAX_SAFE_INTEGER) {
    throw new Error("Montant USDT invalide.");
  }
  const amount = amountMicroUnits;
  const whole = Math.floor(amount / CRYPTO_AMOUNT_SCALE);
  const decimals = String(amount % CRYPTO_AMOUNT_SCALE).padStart(6, "0").replace(/0+$/, "");
  return decimals ? `${whole}.${decimals}` : String(whole);
}
