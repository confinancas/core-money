import { webcrypto } from "node:crypto";
import type { Wrangler } from "./wrangler";

// Chaves VAPID do push (TASK-0704): um par P-256 por instalação, gerado na instalação e gravado como secrets do Worker.
// A chave privada só existe na memória do processo e no stdin do `secret put`: nunca é impressa nem gravada em arquivo.
export const NOMES_VAPID = ["VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "VAPID_PUBLIC_KEY"] as const;
export const NOME_DA_VAPID_PUBLICA = "VAPID_PUBLIC_KEY";

export type SegredosVapid = { privada: string; publica: string };

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

// privada: JWK JSON (com d, x, y); publica: ponto sem compressão (65 bytes) em base64url.
export async function geraSegredosVapid(): Promise<SegredosVapid> {
  const par = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const privada = JSON.stringify(await webcrypto.subtle.exportKey("jwk", par.privateKey));
  const publica = base64url(new Uint8Array(await webcrypto.subtle.exportKey("raw", par.publicKey)));
  return { privada, publica };
}

// Só gera quando falta a pública; já existindo, não mexe (trocar invalidaria todas as inscrições). A pública é gravada
// por último: se a gravação parar no meio, a próxima execução gera o par de novo.
export async function ensureVapid(
  wrangler: Wrangler,
  opcoes: {
    config: string;
    nomesExistentes: string[];
    endereco: string;
    gerar?: () => Promise<SegredosVapid>;
  },
): Promise<"criada" | "ja-existia"> {
  if (opcoes.nomesExistentes.includes(NOME_DA_VAPID_PUBLICA)) return "ja-existia";
  const { privada, publica } = await (opcoes.gerar ?? geraSegredosVapid)();
  await wrangler.gravaSegredo("VAPID_PRIVATE_KEY", privada, opcoes.config);
  await wrangler.gravaSegredo("VAPID_SUBJECT", opcoes.endereco, opcoes.config);
  await wrangler.gravaSegredo(NOME_DA_VAPID_PUBLICA, publica, opcoes.config);
  return "criada";
}
