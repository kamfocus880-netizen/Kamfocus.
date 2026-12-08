import { pollPendingCryptoConfirmations } from "./crypto-payments";

const INTERVAL_MS = 45_000;
let timer: ReturnType<typeof setInterval> | null = null;

/** Retries TRC20 and BEP20 transfers that are still waiting for confirmations. */
export function startCryptoConfirmationWorker() {
  if (timer) return;
  const tick = () => {
    void pollPendingCryptoConfirmations().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "erreur inconnue";
      console.error(`[crypto] nouvelle vérification impossible : ${message}`);
    });
  };
  timer = setInterval(tick, INTERVAL_MS);
  timer.unref?.();
}
