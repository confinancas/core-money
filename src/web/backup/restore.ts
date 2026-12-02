// Restaurar (TASK-0108): decifra e confere no aparelho; depois begin, páginas de 50 linhas e finish.
// Nada dos dados atuais é tocado até o finish, que troca tudo num lote só: erro no meio deixa os dados como estavam.
import { BackupFormatError, type ParsedBackup, parseBackupSql } from "../../shared/backup/format";
import { BACKUP_PAGE_SIZE } from "../../shared/backup/tables";
import { brand } from "../../shared/brand";
import { ApiError, apiEnviar } from "../lib/api";
import { BackupSemCabecalhoError, BackupSenhaError, decryptBackup, PBKDF2_ITERATIONS } from "./crypto";

// Limite diário de escritas do plano gratuito: restaurar N linhas usa perto de 3 × N (preparo, apagar e troca).
export const LINHAS_DO_AVISO = 33_000;

export type ProgressoDaRestauracao = {
  fase: "preparando" | "restaurando" | "conferindo";
  feitas: number;
  total: number;
};

export async function lerBackup(
  bytes: Uint8Array,
  senha: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<ParsedBackup> {
  return parseBackupSql(await decryptBackup(bytes, senha, iterations));
}

export class ContagemDiferenteError extends Error {}

const MENSAGENS: Record<string, string> = {
  backup_mais_novo: `Este backup é de uma versão mais nova do ${brand.name}. Atualize esta instalação (npm run atualizar) e tente de novo.`,
  backup_de_outra_instalacao:
    "Este backup é de outra instalação. Para trazer esses dados, restaure numa instalação nova, no assistente de configuração.",
  backup_sem_voce: `Este backup é de antes de você entrar no ${brand.name}. Peça para quem já estava restaurar.`,
};

// Erros de antes de qualquer escrita (arquivo e senha) e os recusados no começo: nada foi apagado.
export function mensagemDaLeitura(erro: unknown): string {
  if (erro instanceof BackupSenhaError) return erro.message;
  if (erro instanceof BackupSemCabecalhoError || erro instanceof BackupFormatError) {
    return `Este arquivo não é um backup do ${brand.name}.`;
  }
  return "Não deu para ler o arquivo. Tente de novo.";
}

// Erro da restauração. recusa: a API recusou no começo, com a mensagem pronta; senão, parou no meio. Em qualquer
// caso os dados atuais ficam como estavam (a troca é um lote só).
export function mensagemDaRestauracao(erro: unknown): { texto: string; recusa: boolean } {
  if (erro instanceof ApiError && MENSAGENS[erro.code])
    return { texto: MENSAGENS[erro.code] as string, recusa: true };
  const motivo = erro instanceof ApiError ? erro.message : "sem conexão ou erro inesperado";
  return {
    texto: `A restauração parou no meio (${motivo}) Os dados atuais foram mantidos: restaure de novo com o mesmo arquivo.`,
    recusa: false,
  };
}

export async function restaurar(
  backup: ParsedBackup,
  aoProgredir?: (p: ProgressoDaRestauracao) => void,
): Promise<Record<string, number>> {
  const total = backup.totalRows;
  aoProgredir?.({ fase: "preparando", feitas: 0, total });
  await apiEnviar("/api/restore/begin", "POST", {
    schemaVersion: backup.schemaVersion,
    householdId: backup.householdId,
    memberIds: backup.memberIds,
    rowCount: total,
  });
  let feitas = 0;
  for (const tabela of backup.tables) {
    for (let i = 0; i < tabela.rows.length; i += BACKUP_PAGE_SIZE) {
      const fatia = tabela.rows.slice(i, i + BACKUP_PAGE_SIZE);
      await apiEnviar("/api/restore/rows", "POST", {
        table: tabela.name,
        columns: tabela.columns,
        rows: fatia,
      });
      feitas += fatia.length;
      aoProgredir?.({ fase: "restaurando", feitas, total });
    }
  }
  aoProgredir?.({ fase: "conferindo", feitas, total });
  const esperadas = Object.fromEntries(backup.tables.map((t) => [t.name, t.rows.length]));
  const conexoes = backup.tables.find((t) => t.name === "pluggy_connections");
  const colunaId = conexoes?.columns.indexOf("id") ?? -1;
  const { counts } = await apiEnviar<{ counts: Record<string, number> }>("/api/restore/finish", "POST", {
    householdId: backup.householdId,
    memberIds: backup.memberIds,
    connectionIds: conexoes && colunaId >= 0 ? conexoes.rows.map((l) => String(l[colunaId])) : [],
    counts: esperadas,
    columns: Object.fromEntries(backup.tables.map((t) => [t.name, t.columns])),
  });
  for (const [nome, n] of Object.entries(esperadas)) {
    // feature_flags: a flag desta instalação (sem_ia) sobrevive à restauração, então pode haver mais que no arquivo.
    const confere = nome === "feature_flags" ? (counts[nome] ?? 0) >= n : counts[nome] === n;
    if (!confere) throw new ContagemDiferenteError(nome);
  }
  return counts;
}
