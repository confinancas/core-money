import { describe, expect, it } from "vitest";
import { fromBase64Url, toBase64Url } from "../../../src/shared/push/base64url";
import { encryptPayload } from "../../../src/worker/push/webpush";
import vetor from "../../fixtures/push/rfc8291-appendix-a.json";

const enc = new TextEncoder();
const bytes = (t: string) => fromBase64Url(t) as Uint8Array;

async function parDoVetor(privada: string, publica: string): Promise<CryptoKeyPair> {
  const p = bytes(publica);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    d: privada,
    x: toBase64Url(p.slice(1, 33)),
    y: toBase64Url(p.slice(33, 65)),
  };
  const { d: _d, ...soPublica } = jwk;
  const alg = { name: "ECDH", namedCurve: "P-256" };
  return {
    privateKey: await crypto.subtle.importKey("jwk", jwk, alg, true, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("jwk", soPublica, alg, true, []),
  };
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
      k,
      n * 8,
    ),
  );
}

// O lado do receptor (RFC 8291 seção 3.4), só para o teste.
async function decifra(corpo: Uint8Array, uaKeys: CryptoKeyPair, auth: Uint8Array): Promise<string> {
  const salt = corpo.slice(0, 16);
  const idlen = corpo[20] as number;
  const asPublic = corpo.slice(21, 21 + idlen);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeys.publicKey));
  const asKey = await crypto.subtle.importKey(
    "raw",
    asPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const segredo = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaKeys.privateKey, 256),
  );
  const info = new Uint8Array([...enc.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(auth, segredo, info, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const chave = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["decrypt"]);
  const claro = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      chave,
      corpo.slice(21 + idlen),
    ),
  );
  expect(claro[claro.length - 1]).toBe(2);
  return new TextDecoder().decode(claro.slice(0, -1));
}

describe("encryptPayload (RFC 8291)", () => {
  it("reproduz byte a byte o vetor do Apêndice A", async () => {
    const asKeyPair = await parDoVetor(vetor.asPrivate, vetor.asPublic);
    const corpo = await encryptPayload(
      vetor.plaintext,
      { p256dh: vetor.uaPublic, auth: vetor.authSecret },
      { asKeyPair, salt: bytes(vetor.salt) },
    );
    expect(toBase64Url(corpo)).toBe(vetor.body);
  });

  it("com chaves aleatórias, o receptor decifra de volta", async () => {
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const texto = JSON.stringify({ title: "[TEST] Fatura vence em 3 dias", link: "/contas" });
    const corpo = await encryptPayload(texto, { p256dh: toBase64Url(uaPublic), auth: toBase64Url(auth) });
    expect(await decifra(corpo, ua, auth)).toBe(texto);
  });

  it("recusa chave pública que não tem 65 bytes", async () => {
    await expect(encryptPayload("x", { p256dh: "AAAA", auth: vetor.authSecret })).rejects.toThrow();
  });
});
