import { describe, expect, it } from "vitest";
import { ensureSecrets } from "../../../scripts/lib/ensure-secrets";
import { ensureVapid, geraSegredosVapid } from "../../../scripts/lib/vapid";
import { criaWrangler } from "../../../scripts/lib/wrangler";
import { criaCloudflareFalso, estadoInicial } from "./helpers/cloudflare-falso";

describe("chaves VAPID (TASK-0704)", () => {
  it("gera o par P-256: JWK com d, x, y e pública de 65 bytes em base64url", async () => {
    const { privada, publica } = await geraSegredosVapid();
    const jwk = JSON.parse(privada) as Record<string, string>;
    expect(jwk.d).toBeTruthy();
    expect(jwk.x).toBeTruthy();
    expect(jwk.y).toBeTruthy();
    const bytes = Buffer.from(publica, "base64url");
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
    expect(publica).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("grava os três secrets pela entrada padrão só quando falta a pública, sem imprimir nada", async () => {
    const estado = estadoInicial();
    const wrangler = criaWrangler(criaCloudflareFalso(estado));
    await ensureSecrets(wrangler, { config: "c.jsonc", endereco: "https://app.exemplo.workers.dev" });
    const puts = estado.chamadas.filter((c) => c.args[0] === "secret" && c.args[1] === "put");
    expect(puts.filter((p) => p.args[2]?.startsWith("VAPID_"))).toHaveLength(3);
    for (const p of puts) expect(p.args.join(" ")).not.toContain("{");
    expect(estado.segredos.get("VAPID_SUBJECT")).toBe("https://app.exemplo.workers.dev");
    // A privada só vai pelo stdin: nenhuma linha de comando a leva.
    expect(estado.chamadas.every((c) => !c.args.join(" ").includes("\"d\""))).toBe(true);
  });

  it("já existindo a pública, não grava nem troca nada", async () => {
    const estado = estadoInicial();
    estado.segredos.set("VAPID_PUBLIC_KEY", "antiga");
    const wrangler = criaWrangler(criaCloudflareFalso(estado));
    const r = await ensureVapid(wrangler, {
      config: "c.jsonc",
      nomesExistentes: ["VAPID_PUBLIC_KEY"],
      endereco: "https://x.workers.dev",
    });
    expect(r).toBe("ja-existia");
    expect(estado.segredos.get("VAPID_PUBLIC_KEY")).toBe("antiga");
    expect(estado.chamadas.filter((c) => c.args[1] === "put")).toHaveLength(0);
  });
});
