import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { RECEIPT_MAX_BYTES } from "@/shared/airtel-receipt";

/** No public PUT ticket. The authenticated backend checks the bytes before storing them. */
export async function readAirtelPaymentProof(uri: string): Promise<string> {
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    if (!response.ok) throw new Error("Impossible de lire la preuve sélectionnée.");
    const blob = await response.blob();
    if (!blob.size || blob.size > RECEIPT_MAX_BYTES) throw new Error("La preuve dépasse 6 Mo.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    return btoa(chunks.join(""));
  }
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || !info.size || info.size > RECEIPT_MAX_BYTES) throw new Error("La preuve dépasse 6 Mo ou ne peut pas être lue.");
  const encoded = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  if (encoded.length > Math.ceil(RECEIPT_MAX_BYTES / 3) * 4) throw new Error("La preuve dépasse 6 Mo.");
  return encoded;
}
