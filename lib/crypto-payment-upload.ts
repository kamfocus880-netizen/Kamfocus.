import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { CRYPTO_PROOF_MAX_BYTES } from "@/shared/crypto-payments";

/** Reads a local original image; the authenticated API performs validation and private storage. */
export async function readCryptoPaymentProof(uri: string): Promise<string> {
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    if (!response.ok) throw new Error("La capture choisie ne peut pas être lue.");
    const blob = await response.blob();
    if (!blob.size || blob.size > CRYPTO_PROOF_MAX_BYTES) throw new Error("La capture dépasse 6 Mo.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    return btoa(chunks.join(""));
  }
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || !info.size || info.size > CRYPTO_PROOF_MAX_BYTES) throw new Error("La capture dépasse 6 Mo ou ne peut pas être lue.");
  const data = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  if (data.length > Math.ceil(CRYPTO_PROOF_MAX_BYTES / 3) * 4) throw new Error("La capture dépasse 6 Mo.");
  return data;
}
