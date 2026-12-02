// Cifra do backup no navegador (TASK-0108): "MMBK1" + sal (16) + IV (12) + AES-GCM 256, chave PBKDF2-SHA256.
// A senha nunca sai do aparelho. `iterations` é parâmetro só para os testes.
export const MAGIC = "MMBK1";
export const PBKDF2_ITERATIONS = 600_000;
const SAL = 16;
const IV = 12;

export class BackupSenhaError extends Error {
  constructor() {
    super("Senha errada ou arquivo corrompido. Nada foi apagado.");
    this.name = "BackupSenhaError";
  }
}

export class BackupSemCabecalhoError extends Error {
  constructor() {
    super("Este arquivo não é um backup do Matrimoney.");
    this.name = "BackupSemCabecalhoError";
  }
}

async function chaveDaSenha(senha: string, sal: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: sal, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptBackup(
  texto: string,
  senha: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<Uint8Array<ArrayBuffer>> {
  const sal = crypto.getRandomValues(new Uint8Array(SAL));
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const chave = await chaveDaSenha(senha, sal, iterations);
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chave, new TextEncoder().encode(texto)),
  );
  const cabecalho = new TextEncoder().encode(MAGIC);
  const saida = new Uint8Array(cabecalho.length + SAL + IV + cifrado.length);
  saida.set(cabecalho, 0);
  saida.set(sal, cabecalho.length);
  saida.set(iv, cabecalho.length + SAL);
  saida.set(cifrado, cabecalho.length + SAL + IV);
  return saida;
}

export async function decryptBackup(
  bytes: Uint8Array,
  senha: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const cabecalho = new TextEncoder().encode(MAGIC);
  const minimo = cabecalho.length + SAL + IV + 16;
  if (bytes.length < minimo || !cabecalho.every((b, i) => bytes[i] === b)) {
    throw new BackupSemCabecalhoError();
  }
  const sal = bytes.slice(cabecalho.length, cabecalho.length + SAL);
  const iv = bytes.slice(cabecalho.length + SAL, cabecalho.length + SAL + IV);
  const cifrado = bytes.slice(cabecalho.length + SAL + IV);
  try {
    const chave = await chaveDaSenha(senha, sal, iterations);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, chave, cifrado));
  } catch {
    throw new BackupSenhaError();
  }
}
