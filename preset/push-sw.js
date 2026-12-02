// Eventos de push do service worker (TASK-0704). Sem dados, o título é neutro: o núcleo serve mais de uma marca. O preset do Vite o emite na raiz do build, e o Workbox o carrega com
// importScripts. Sempre mostra um aviso: no iPhone, push sem aviso cancela a inscrição.
self.addEventListener("push", (event) => {
  let dados = {};
  try {
    dados = event.data ? event.data.json() : {};
  } catch {
    dados = {};
  }
  const titulo = typeof dados.title === "string" && dados.title !== "" ? dados.title : "Novo aviso";
  const link = typeof dados.link === "string" && dados.link.startsWith("/") ? dados.link : "/notificacoes";
  event.waitUntil(
    self.registration.showNotification(titulo, {
      body: typeof dados.body === "string" ? dados.body : "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: typeof dados.tag === "string" ? dados.tag : undefined,
      data: { link },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = event.notification.data?.link;
  // "//host" é outro site: só caminho do próprio app.
  const caminho =
    typeof link === "string" && link.startsWith("/") && !link.startsWith("//") ? link : "/notificacoes";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (janelas) => {
      const janela = janelas[0];
      if (janela) {
        await janela.focus();
        if ("navigate" in janela) await janela.navigate(caminho);
        return;
      }
      await self.clients.openWindow(caminho);
    }),
  );
});
