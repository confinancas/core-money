// Web Push com a WebCrypto do Worker (TASK-0704): cifra RFC 8291 (aes128gcm, RFC 8188) e assinatura VAPID (RFC 8292).
// Sem dependência. Nada aqui registra o endpoint nem a carga: o endpoint tem o token do serviço de push.

import { fromBase64Url, toBase64Url } from "../../shared/push/base64url";

const texto = new TextEncoder();

export type Vapid = { publicKey: string; privateJwk: JsonWebKey; subject: string };
export type Inscricao = { endpoint: string; p256dh: string; auth: string };

// Faltando algum secret (ou JWK ilegível), o push some sem erro.
export function lerVapid(env: {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}): Vapid | null {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privada, VAPID_SUBJECT: subject } = env;
  if (!publicKey || !privada || !subject) return null;
  try {
    const privateJwk = JSON.parse(privada) as JsonWebKey;
    if (typeof privateJwk.d !== "string") return null;
    return { publicKey, privateJwk, subject };
  } catch {
    return null;
  }
}

const concatena = (...partes: Uint8Array[]): Uint8Array => {
  const saida = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let posicao = 0;
  for (const parte of partes) {
    saida.set(parte, posicao);
    posicao += parte.length;
  }
  return saida;
};

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const chave = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
    chave,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

// asKeyPair e salt existem só para o teste com o vetor da RFC 8291.
export async function encryptPayload(
  plaintext: string,
  sub: { p256dh: string; auth: string },
  opts: { asKeyPair?: CryptoKeyPair; salt?: Uint8Array } = {},
): Promise<Uint8Array> {
  const uaPublic = fromBase64Url(sub.p256dh);
  const auth = fromBase64Url(sub.auth);
  if (!uaPublic || uaPublic.length !== 65 || !auth) throw new Error("inscricao_invalida");
  const par =
    opts.asKeyPair ??
    ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair);
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const segredo = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey } as unknown as Parameters<SubtleCrypto["deriveBits"]>[0],
      par.privateKey,
      256,
    ),
  );
  const ikm = await hkdf(
    auth,
    segredo,
    concatena(texto.encode("WebPush: info"), new Uint8Array([0]), uaPublic, asPublic),
    32,
  );
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, texto.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, texto.encode("Content-Encoding: nonce\0"), 12);
  const chave = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  // Registro único: texto + delimitador 0x02.
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      chave,
      concatena(texto.encode(plaintext), new Uint8Array([2])) as BufferSource,
    ),
  );
  const cabecalho = new Uint8Array(21);
  cabecalho.set(salt, 0);
  new DataView(cabecalho.buffer).setUint32(16, 4096);
  cabecalho[20] = asPublic.length;
  return concatena(cabecalho, asPublic, cifrado);
}

// `Authorization: vapid t=<jwt>, k=<chave pública>`. O chamador guarda um por origem em cada execução.
export async function vapidAuthorization(endpoint: string, vapid: Vapid, agora: Date): Promise<string> {
  const cabecalho = toBase64Url(texto.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = toBase64Url(
    texto.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(agora.getTime() / 1000) + 12 * 60 * 60,
        sub: vapid.subject,
      }),
    ),
  );
  const chave = await crypto.subtle.importKey(
    "jwk",
    vapid.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const assinatura = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      chave,
      texto.encode(`${cabecalho}.${claims}`),
    ),
  );
  return `vapid t=${cabecalho}.${claims}.${toBase64Url(assinatura)}, k=${vapid.publicKey}`;
}

export type RespostaDoEnvio = { status: number; apagar: boolean };

// status 0 = falha de rede. 404, 410, 400 e 403 apagam a inscrição; o resto (inclusive 413, 429, 5xx) só mantém.
export async function sendPush(
  sub: Inscricao,
  carga: string,
  authorization: string,
  doFetch: typeof fetch,
): Promise<RespostaDoEnvio> {
  try {
    const corpo = await encryptPayload(carga, sub);
    const resposta = await doFetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "normal",
        Authorization: authorization,
      },
      body: corpo as BodyInit,
    });
    return { status: resposta.status, apagar: [404, 410, 400, 403].includes(resposta.status) };
  } catch {
    return { status: 0, apagar: false };
  }
}
