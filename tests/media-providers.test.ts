import { describe, expect, it } from "vitest";
import { consumeMediaResponse } from "../server/services/media-providers";

describe("limites des réponses médias", () => {
  it("consomme un média dans la limite autorisée et conserve son type MIME", async () => {
    const response = new Response(Buffer.from("image"), {
      headers: { "content-type": "image/png" },
    });

    await expect(consumeMediaResponse(response, 5)).resolves.toEqual({
      data: Buffer.from("image"),
      contentType: "image/png",
    });
  });

  it("interrompt un flux dès que le plafond est dépassé", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2));
        controller.enqueue(Uint8Array.of(3));
        controller.close();
      },
    });
    const response = new Response(body, { headers: { "content-type": "video/mp4" } });

    await expect(consumeMediaResponse(response, 2)).rejects.toThrow("taille maximale autorisée");
  });
});
