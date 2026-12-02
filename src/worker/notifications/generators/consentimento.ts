// Consentimento (TASK-0702): banco conectado cujo consentimento vence nos próximos 30 dias. A chave leva a data de
// expiração: renovado, o consentimento novo gera outra notificação na janela seguinte.
import { addDays } from "../../../shared/cycle";
import { ddmm, type Generator, linhas, linkDoTipo, notificacao, SO_DE_MANHA } from "./types";

type Banco = { id: string; institution_name: string; expira_em: string };

const SQL = `SELECT bi.id AS id, bi.institution_name AS institution_name, substr(bi.consent_expires_at, 1, 10) AS expira_em
  FROM bank_items AS bi JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND bi.consent_expires_at IS NOT NULL
    AND substr(bi.consent_expires_at, 1, 10) BETWEEN ? AND ?`;

export const consentimento: Generator = {
  kind: "consentimento",
  slots: SO_DE_MANHA,
  queries: (db, ctx) => [db.$client.prepare(SQL).bind(ctx.householdId, ctx.today, addDays(ctx.today, 30))],
  build: (ctx, [resultado]) =>
    linhas<Banco>(resultado).map((b) =>
      notificacao(ctx, "consentimento", {
        title: `Consentimento do ${b.institution_name} vence em ${ddmm(b.expira_em)}`,
        body: "Renove para o banco continuar atualizando.",
        dedupeKey: `consentimento:${b.id}:${b.expira_em}`,
        link: linkDoTipo("consentimento", ":bankItemId", b.id),
      }),
    ),
};
