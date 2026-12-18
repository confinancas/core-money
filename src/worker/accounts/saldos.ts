import type { ContaComSaldo, TipoDeConta } from "../../shared/saldos";

// A sincronização grava todas as contas do banco com a mesma hora. A que não veio na última leitura (caixinha resgatada,
// conta encerrada) fica com o saldo antigo e sai da soma. Pede a conta com o alias `a`.
export const SO_DA_ULTIMA_LEITURA = `a.balance_at = (SELECT MAX(u.balance_at) FROM accounts AS u WHERE u.bank_item_id = a.bank_item_id)`;

// Contas com saldo do lar (TASK-0225): correntes, poupanças e caixinhas de bancos conectados. Investimento fica de fora,
// e o banco interno das despesas lançadas à mão nasce desconectado. Poucas linhas: uma por conta.
export const SQL_CONTAS_COM_SALDO = `SELECT a.id, a.kind, a.name, a.balance_cents, a.overdraft_used_cents, a.balance_at,
    bi.institution_name, bi.institution_color, pc.label
  FROM accounts AS a
  JOIN bank_items AS bi ON bi.id = a.bank_item_id
  JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND a.kind IN ('corrente', 'poupanca', 'caixinha')
    AND ${SO_DA_ULTIMA_LEITURA}
  ORDER BY bi.created_at, bi.id, a.kind, a.id`;

type Linha = {
  id: string;
  kind: TipoDeConta;
  name: string;
  balance_cents: number;
  overdraft_used_cents: number;
  balance_at: string;
  institution_name: string;
  institution_color: string | null;
  label: string;
};

export const contasComSaldo = (resultado: D1Result<unknown> | undefined): ContaComSaldo[] =>
  ((resultado?.results ?? []) as Linha[]).map((linha) => ({
    id: linha.id,
    bankName: linha.institution_name,
    bankColor: linha.institution_color,
    connectionLabel: linha.label,
    kind: linha.kind,
    name: linha.name,
    balanceCents: linha.balance_cents,
    overdraftCents: linha.overdraft_used_cents,
    balanceAt: linha.balance_at,
  }));
