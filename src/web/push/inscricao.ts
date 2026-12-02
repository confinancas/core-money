// Inscrição de push do aparelho (TASK-0704). Só o navegador fala com o PushManager; o servidor guarda a inscrição.
// A permissão só é pedida em ativar(), que a tela chama num toque.
import { fromBase64Url } from "../../shared/push/base64url";
import { apiEnviar, apiFetch } from "../lib/api";

export type EstadoDoPush = "sem_suporte" | "instale" | "negado" | "ativo" | "inativo";
export type ConfigDoPush = { enabled: boolean; publicKey?: string };

const CHAVE_DESLIGADO = "mm.push.desligado";

// Quem desligou o aviso neste aparelho não é inscrito de novo ao abrir o app.
const lerFlag = (): boolean => {
  try {
    return localStorage.getItem(CHAVE_DESLIGADO) === "1";
  } catch {
    return false;
  }
};
const gravaFlag = (ligada: boolean): void => {
  try {
    if (ligada) localStorage.setItem(CHAVE_DESLIGADO, "1");
    else localStorage.removeItem(CHAVE_DESLIGADO);
  } catch {
    // Sem armazenamento: o aparelho só não lembra a escolha.
  }
};
export const desligadoNesteAparelho = lerFlag;

const ehApple = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const instalado = (): boolean =>
  window.matchMedia?.("(display-mode: standalone)").matches === true ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

const temSuporte = (): boolean =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function inscricaoAtual(): Promise<PushSubscription | null> {
  const registro = await navigator.serviceWorker.ready;
  return registro.pushManager.getSubscription();
}

export async function estadoDoPush(): Promise<EstadoDoPush> {
  if (ehApple() && !instalado()) return "instale";
  if (!temSuporte()) return "sem_suporte";
  if (Notification.permission === "denied") return "negado";
  try {
    return (await inscricaoAtual()) ? "ativo" : "inativo";
  } catch {
    return "sem_suporte";
  }
}

export const lerConfigDoPush = (): Promise<ConfigDoPush> =>
  apiFetch<ConfigDoPush>("/api/push/config", {}, { semRedirecionarNaSessao: true });

const mesmaChave = (a: ArrayBuffer | null | undefined, b: Uint8Array): boolean =>
  a != null && a.byteLength === b.length && new Uint8Array(a).every((byte, i) => byte === b[i]);

async function inscrever(registro: ServiceWorkerRegistration, publicKey: string): Promise<PushSubscription> {
  const chave = fromBase64Url(publicKey);
  if (!chave) throw new Error("chave_invalida");
  return registro.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: chave as BufferSource,
  });
}

const enviaAoServidor = (sub: PushSubscription): Promise<unknown> =>
  apiEnviar("/api/push/subscriptions", "POST", sub.toJSON());

// Sempre chamada num toque. Devolve o estado em que o aparelho ficou.
// A config já vem lida pela tela: no Safari do iOS, a pergunta de permissão tem de sair direto do toque, sem rede antes.
export async function ativar(config: ConfigDoPush): Promise<EstadoDoPush> {
  if ((await Notification.requestPermission()) !== "granted") return "negado";
  if (!config.enabled || !config.publicKey) return "sem_suporte";
  const registro = await navigator.serviceWorker.ready;
  await enviaAoServidor(await inscrever(registro, config.publicKey));
  gravaFlag(false);
  return "ativo";
}

export async function desativar(): Promise<void> {
  gravaFlag(true);
  const sub = await inscricaoAtual();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  try {
    await apiFetch(
      "/api/push/subscriptions",
      {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint }),
      },
      { semRedirecionarNaSessao: true },
    );
  } catch {
    // O servidor apaga sozinho a inscrição que o serviço de push recusar.
  }
}

// Ao abrir o app, com a permissão dada e o push ligado: sem inscrição, ou com outra chave pública (instalação nova ou
// backup restaurado), inscreve de novo; depois, um POST garante que o servidor tem a inscrição. Nunca pede permissão.
export async function ressincronizar(): Promise<void> {
  if (!temSuporte() || Notification.permission !== "granted" || lerFlag()) return;
  try {
    const config = await lerConfigDoPush();
    if (!config.enabled || !config.publicKey) return;
    const registro = await navigator.serviceWorker.ready;
    let sub = await registro.pushManager.getSubscription();
    const chaveAtual = fromBase64Url(config.publicKey);
    if (sub && chaveAtual && !mesmaChave(sub.options.applicationServerKey, chaveAtual)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await inscrever(registro, config.publicKey);
    await enviaAoServidor(sub);
  } catch {
    // Segundo plano: falhar não incomoda; a próxima abertura tenta de novo.
  }
}
