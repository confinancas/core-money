import { describe, expect, it } from "vitest";
import { geraSegredosVapid } from "../../../scripts/lib/vapid";
import { fromBase64Url } from "../../../src/worker/push/base64url";
import { lerVapid, vapidAuthorization } from "../../../src/worker/push/webpush";

describe("vapidAuthorization (RFC 8292)", () => {
  it("monta o cabeçalho, com aud = origem, exp em 12 h e assinatura verificável", async () => {
    const { privada, publica } = await geraSegredosVapid();
    const vapid = lerVapid({
      VAPID_PUBLIC_KEY: publica,
      VAPID_PRIVATE_KEY: privada,
      VAPID_SUBJECT: "https://app.example.com",
    });
    expect(vapid).not.toBeNull();
    const agora = new Date("2026-12-01T12:00:00.000Z");
    const cab = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", vapid as never, agora);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^.,]+), k=(.+)$/.exec(cab);
    expect(m).not.toBeNull();
    const [, h, c, s, k] = m as RegExpExecArray;
    expect(k).toBe(publica);
    const dec = (t: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(t) as Uint8Array));
    expect(dec(h as string)).toEqual({ typ: "JWT", alg: "ES256" });
    expect(dec(c as string)).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: Math.floor(agora.getTime() / 1000) + 43200,
      sub: "https://app.example.com",
    });
    const chave = await crypto.subtle.importKey(
      "raw",
      fromBase64Url(publica) as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const assinatura = fromBase64Url(s as string) as Uint8Array;
    expect(assinatura).toHaveLength(64);
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      chave,
      assinatura as BufferSource,
      new TextEncoder().encode(`${h}.${c}`),
    );
    expect(ok).toBe(true);
  });

  it("sem algum secret, lerVapid devolve null", () => {
    expect(lerVapid({ VAPID_PUBLIC_KEY: "a", VAPID_SUBJECT: "https://x.example.com" })).toBeNull();
    expect(lerVapid({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "nao-json", VAPID_SUBJECT: "s" })).toBeNull();
  });
});
