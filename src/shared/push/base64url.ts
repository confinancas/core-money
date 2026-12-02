// base64url sem preenchimento (RFC 7515), para as chaves e os cabeçalhos do Web Push (TASK-0704).
export function toBase64Url(bytes: Uint8Array): string {
  let texto = "";
  for (const byte of bytes) texto += String.fromCharCode(byte);
  return btoa(texto).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

// Devolve null para texto que não seja base64url válido.
export function fromBase64Url(texto: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(texto) || texto.length % 4 === 1) return null;
  const padrao = texto.replaceAll("-", "+").replaceAll("_", "/");
  const binario = atob(padrao + "=".repeat((4 - (padrao.length % 4)) % 4));
  return Uint8Array.from(binario, (c) => c.charCodeAt(0));
}
