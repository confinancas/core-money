// Exportar (TASK-0108): o navegador lê as tabelas em páginas de 50 linhas, monta o .sql e cifra com a senha.
import { type BackupTable, type BackupValue, buildBackupSql } from "../../shared/backup/format";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { ApiError, apiFetch } from "../lib/api";
import { encryptBackup, PBKDF2_ITERATIONS } from "./crypto";

type Meta = {
  schemaVersion: number;
  appVersion: string;
  householdId: string;
  memberIds: string[];
  tables: { name: string; columns: string[]; rowCount: number }[];
};
type Pagina = { rows: BackupValue[][]; next: number | null };

export type ProgressoDaExportacao = { fase: "lendo" | "cifrando"; feitas: number; total: number };

export const SENHA_MINIMA = 10;

export function nomeDoBackup(agora: Date = new Date()): string {
  return `matrimoney-backup-${todayInSaoPaulo(agora)}.sql.enc`;
}

async function lerTabelas(aoProgredir?: (p: ProgressoDaExportacao) => void) {
  const meta = await apiFetch<Meta>("/api/backup/meta");
  const total = meta.tables.reduce((soma, t) => soma + t.rowCount, 0);
  const tabelas: BackupTable[] = [];
  let feitas = 0;
  aoProgredir?.({ fase: "lendo", feitas, total });
  for (const t of meta.tables) {
    const rows: BackupValue[][] = [];
    let depoisDe = 0;
    for (;;) {
      const pagina = await apiFetch<Pagina>(
        `/api/backup/rows?table=${encodeURIComponent(t.name)}&after=${depoisDe}`,
      );
      rows.push(...pagina.rows);
      feitas += pagina.rows.length;
      aoProgredir?.({ fase: "lendo", feitas, total });
      if (pagina.next === null) break;
      depoisDe = pagina.next;
    }
    tabelas.push({ name: t.name, columns: t.columns, rows });
  }
  const depois = await apiFetch<Meta>("/api/backup/meta");
  const estavel = tabelas.every((t, i) => {
    const antes = meta.tables[i]?.rowCount;
    return t.rows.length === antes && depois.tables[i]?.rowCount === antes;
  });
  return { meta, tabelas, feitas, total, estavel };
}

export async function montarBackup(opcoes: {
  senha: string;
  aoProgredir?: (p: ProgressoDaExportacao) => void;
  iterations?: number;
  agora?: Date;
}): Promise<{ nome: string; bytes: Uint8Array<ArrayBuffer>; linhas: number }> {
  const { senha, aoProgredir, iterations = PBKDF2_ITERATIONS, agora = new Date() } = opcoes;
  // Sincronização ou lançamento no meio da leitura muda as contagens: relê o meta no fim e, se mudou, refaz uma vez.
  let lido = await lerTabelas(aoProgredir);
  if (!lido.estavel) lido = await lerTabelas(aoProgredir);
  if (!lido.estavel) {
    throw new ApiError(
      409,
      "dados_mudaram",
      "Os dados mudaram durante o backup. Tente de novo em alguns minutos.",
    );
  }
  const { meta, tabelas, feitas, total } = lido;
  aoProgredir?.({ fase: "cifrando", feitas, total });
  const sql = await buildBackupSql({
    appVersion: meta.appVersion,
    schemaVersion: meta.schemaVersion,
    createdAt: agora.toISOString(),
    householdId: meta.householdId,
    memberIds: meta.memberIds,
    tables: tabelas,
  });
  const bytes = await encryptBackup(sql, senha, iterations);
  const linhas = tabelas.reduce((soma, t) => soma + t.rows.length, 0);
  return { nome: nomeDoBackup(agora), bytes, linhas };
}
