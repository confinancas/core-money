import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toBase64Url } from "../../../../src/shared/push/base64url";

vi.mock("../../../../src/web/lib/api", () => ({ apiFetch: vi.fn(), apiEnviar: vi.fn() }));

import { apiEnviar, apiFetch } from "../../../../src/web/lib/api";
import { ativar, desativar, estadoDoPush, ressincronizar } from "../../../../src/web/push/inscricao";

// Estados do navegador com `navigator`, `Notification` e o PushManager falsos (TASK-0704, cenários 1, 7, 8, 9 e 10).
const CHAVE_ATUAL = new Uint8Array(65).fill(7);
const CHAVE_ANTIGA = new Uint8Array(65).fill(9);
const PUBLICA = toBase64Url(CHAVE_ATUAL);

type Falso = ReturnType<typeof montaNavegador>;

function montaNavegador(opcoes: {
  permissao?: NotificationPermission;
  inscricao?: { endpoint: string; chave: Uint8Array } | null;
  ua?: string;
  standalone?: boolean;
  suporte?: boolean;
}) {
  const sub = opcoes.inscricao
    ? {
        endpoint: opcoes.inscricao.endpoint,
        options: { applicationServerKey: opcoes.inscricao.chave.buffer },
        unsubscribe: vi.fn(async () => true),
        toJSON: () => ({ endpoint: opcoes.inscricao?.endpoint, keys: { p256dh: "p", auth: "a" } }),
      }
    : null;
  const nova = {
    endpoint: "https://fcm.googleapis.com/fcm/send/TEST-nova",
    options: { applicationServerKey: CHAVE_ATUAL.buffer },
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/TEST-nova",
      keys: { p256dh: "p", auth: "a" },
    }),
  };
  const pushManager = {
    getSubscription: vi.fn(async () => sub),
    subscribe: vi.fn(async (_opcoes?: unknown) => nova),
  };
  const requestPermission = vi.fn(async () => opcoes.permissao ?? "granted");
  const suporte = opcoes.suporte ?? true;
  vi.stubGlobal("navigator", {
    userAgent: opcoes.ua ?? "Mozilla/5.0 (Linux; Android 14) Chrome/130",
    platform: "Linux armv8l",
    maxTouchPoints: 5,
    standalone: opcoes.standalone,
    ...(suporte ? { serviceWorker: { ready: Promise.resolve({ pushManager }) } } : {}),
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  if (suporte) vi.stubGlobal("PushManager", class {});
  else vi.stubGlobal("PushManager", undefined);
  vi.stubGlobal(
    "Notification",
    Object.assign(class {}, { permission: opcoes.permissao ?? "default", requestPermission }),
  );
  if (!suporte) {
    // Sem PushManager na janela.
    delete (window as unknown as Record<string, unknown>).PushManager;
  }
  return { pushManager, requestPermission, sub, nova };
}

beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
  vi.mocked(apiEnviar).mockReset();
  localStorage.clear();
  vi.mocked(apiFetch).mockResolvedValue({ enabled: true, publicKey: PUBLICA });
});
afterEach(() => vi.unstubAllGlobals());

describe("estadoDoPush", () => {
  it("sem suporte no navegador", async () => {
    montaNavegador({ suporte: false });
    expect(await estadoDoPush()).toBe("sem_suporte");
  });

  it("iPhone fora do modo instalado pede para instalar primeiro", async () => {
    montaNavegador({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari", suporte: false });
    expect(await estadoDoPush()).toBe("instale");
  });

  it("iPhone instalado segue o fluxo normal", async () => {
    montaNavegador({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", standalone: true });
    expect(await estadoDoPush()).toBe("inativo");
  });

  it("permissão negada", async () => {
    montaNavegador({ permissao: "denied" });
    expect(await estadoDoPush()).toBe("negado");
  });

  it("com inscrição no aparelho, ativo", async () => {
    montaNavegador({ permissao: "granted", inscricao: { endpoint: "https://x", chave: CHAVE_ATUAL } });
    expect(await estadoDoPush()).toBe("ativo");
  });
});

describe("ativar e desativar", () => {
  it("ativar pede a permissão, inscreve com a chave do servidor e envia o POST", async () => {
    const n = montaNavegador({ permissao: "default" });
    n.requestPermission.mockResolvedValue("granted");
    expect(await ativar({ enabled: true, publicKey: PUBLICA })).toBe("ativo");
    const args = n.pushManager.subscribe.mock.calls[0]?.[0] as unknown as {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    };
    expect(args.userVisibleOnly).toBe(true);
    expect([...args.applicationServerKey]).toEqual([...CHAVE_ATUAL]);
    expect(apiEnviar).toHaveBeenCalledWith("/api/push/subscriptions", "POST", n.nova.toJSON());
  });

  it("a permissão é a primeira coisa do toque: nenhuma chamada de rede antes dela (Safari do iOS)", async () => {
    const n = montaNavegador({ permissao: "default" });
    let redeAntes = -1;
    n.requestPermission.mockImplementation(async () => {
      redeAntes = vi.mocked(apiFetch).mock.calls.length + vi.mocked(apiEnviar).mock.calls.length;
      return "granted";
    });
    await ativar({ enabled: true, publicKey: PUBLICA });
    expect(redeAntes).toBe(0);
    expect(apiFetch).not.toHaveBeenCalledWith("/api/push/config", expect.anything(), expect.anything());
  });

  it("permissão negada no toque: não inscreve", async () => {
    const n = montaNavegador({ permissao: "default" });
    n.requestPermission.mockResolvedValue("denied");
    expect(await ativar({ enabled: true, publicKey: PUBLICA })).toBe("negado");
    expect(n.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("desativar cancela a inscrição, avisa o servidor e lembra a escolha", async () => {
    const n = montaNavegador({
      permissao: "granted",
      inscricao: { endpoint: "https://x", chave: CHAVE_ATUAL },
    });
    await desativar();
    expect(n.sub?.unsubscribe).toHaveBeenCalled();
    expect(vi.mocked(apiFetch).mock.calls[0]?.[1]).toMatchObject({ method: "DELETE" });
    // Quem desligou não é inscrito de novo ao abrir o app.
    await ressincronizar();
    expect(n.pushManager.subscribe).not.toHaveBeenCalled();
  });
});

describe("ressincronizar", () => {
  it("cenário 7: com uma inscrição de outra chave, cancela, inscreve de novo e grava", async () => {
    const n = montaNavegador({
      permissao: "granted",
      inscricao: { endpoint: "https://velha", chave: CHAVE_ANTIGA },
    });
    await ressincronizar();
    expect(n.sub?.unsubscribe).toHaveBeenCalled();
    expect(n.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(apiEnviar).toHaveBeenCalledWith("/api/push/subscriptions", "POST", n.nova.toJSON());
  });

  it("com a chave igual, só reenvia a inscrição que já existe", async () => {
    const n = montaNavegador({
      permissao: "granted",
      inscricao: { endpoint: "https://ok", chave: CHAVE_ATUAL },
    });
    await ressincronizar();
    expect(n.pushManager.subscribe).not.toHaveBeenCalled();
    expect(apiEnviar).toHaveBeenCalledWith("/api/push/subscriptions", "POST", n.sub?.toJSON());
  });

  it("sem permissão dada, nada acontece (nunca pede a permissão)", async () => {
    const n = montaNavegador({ permissao: "default" });
    await ressincronizar();
    expect(apiFetch).not.toHaveBeenCalled();
    expect(n.requestPermission).not.toHaveBeenCalled();
  });

  it("push desligado no servidor: não inscreve", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ enabled: false });
    const n = montaNavegador({ permissao: "granted" });
    await ressincronizar();
    expect(n.pushManager.subscribe).not.toHaveBeenCalled();
  });
});
