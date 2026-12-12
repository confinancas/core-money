import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyEdits, modify, parse } from "jsonc-parser";
import { ErroDeUso } from "./marca";

// Configuração gerada a partir do wrangler.jsonc do app, só para a instalação (TASK-0101).
// Edita só name e o binding DB; o resto (crons, assets, flags, comentários e migrations_dir) fica como está.
export const CONFIG_DA_INSTALACAO = "wrangler.instalacao.jsonc";

// O wrangler.jsonc versionado do app. Lido só para gerar a configuração da instalação; nunca é alterado.
export function leWranglerJsonc(pastaApp: string): string {
  const caminho = join(pastaApp, "wrangler.jsonc");
  if (!existsSync(caminho)) {
    throw new ErroDeUso("Sem wrangler.jsonc nesta pasta: rode este comando na raiz do seu app.");
  }
  return readFileSync(caminho, "utf8");
}

// A fila da importação (TASK-0204): o instalador a cria com este nome, e o wrangler.jsonc do app a declara.
export const FILA_DA_IMPORTACAO = "matrimoney-sync";

type ConfigDoApp = {
  triggers?: { crons?: unknown };
  queues?: { producers?: { binding?: unknown; queue?: unknown }[]; consumers?: { queue?: unknown }[] };
};

// Sem o cron e a fila, o deploy passa, mas a importação fica parada em 0% e as tarefas do cron nunca rodam
// (aconteceu no app em 2026-12-12). Recusa antes de criar qualquer coisa na Cloudflare.
export function confereFilaECron(textoDoWranglerJsonc: string): void {
  const config = parse(textoDoWranglerJsonc) as ConfigDoApp | undefined;
  const crons = config?.triggers?.crons;
  if (!Array.isArray(crons) || crons.length === 0) {
    throw new ErroDeUso(
      `O wrangler.jsonc do app não tem o cron do núcleo. Acrescente: "triggers": { "crons": ["*/5 * * * *"] }`,
    );
  }
  const { producers, consumers } = config?.queues ?? {};
  const produz =
    Array.isArray(producers) &&
    producers.some((p) => p?.binding === "SYNC_QUEUE" && p?.queue === FILA_DA_IMPORTACAO);
  const consome = Array.isArray(consumers) && consumers.some((c) => c?.queue === FILA_DA_IMPORTACAO);
  if (!produz || !consome) {
    throw new ErroDeUso(
      `O wrangler.jsonc do app não tem a fila ${FILA_DA_IMPORTACAO} (produtor SYNC_QUEUE e consumidor). Acrescente: "queues": { "producers": [{ "binding": "SYNC_QUEUE", "queue": "${FILA_DA_IMPORTACAO}" }], "consumers": [{ "queue": "${FILA_DA_IMPORTACAO}", "max_batch_size": 1, "max_retries": 3, "max_concurrency": 1 }] }`,
    );
  }
}

export const CABECALHO_DA_CONFIG =
  "// Gerado por npm run instalar. Não edite: o próximo instalar sobrescreve.";

const FORMATACAO = { insertSpaces: true, tabSize: 2, eol: "\n" } as const;

export type DadosDaConfig = { nome: string; bancoNome: string; bancoId: string };

export function geraConfigDaInstalacao(textoDoWranglerJsonc: string, dados: DadosDaConfig): string {
  const config = parse(textoDoWranglerJsonc) as { d1_databases?: unknown } | undefined;
  const bancos = Array.isArray(config?.d1_databases) ? (config.d1_databases as { binding?: unknown }[]) : [];
  const posicao = bancos.findIndex((banco) => banco?.binding === "DB");
  if (posicao < 0) {
    throw new ErroDeUso("O wrangler.jsonc do app precisa de um banco D1 com o binding DB.");
  }

  let texto = textoDoWranglerJsonc;
  const edita = (caminho: (string | number)[], valor: string) => {
    texto = applyEdits(texto, modify(texto, caminho, valor, { formattingOptions: FORMATACAO }));
  };
  edita(["name"], dados.nome);
  edita(["d1_databases", posicao, "database_name"], dados.bancoNome);
  edita(["d1_databases", posicao, "database_id"], dados.bancoId);
  return `${CABECALHO_DA_CONFIG}\n${texto}`;
}
