// Entradas do ciclo na tela Renda (TASK-0904): o contrato de GET /api/cycle/income/entries, dos dois lados.

export type EntradaDaRenda = {
  transactionId: string;
  movement: string;
  localDate: string;
  amountCents: number;
  customName: string | null;
  counterpartyName: string | null;
  originalDescription: string;
  institutionName: string | null;
  incomeSubtype: string | null;
  hidden: boolean;
};

export type EntradaPendente = {
  transactionId: string;
  movement: string;
  amountCents: number;
  localDate: string;
  counterpartyName: string | null;
  institutionName: string | null;
};

export type EntradasDoCiclo = {
  cycleKey: string;
  pending: { count: number; first: EntradaPendente | null };
  variable: EntradaDaRenda[];
  reimbursements: EntradaDaRenda[];
};

export const LIMITE_DE_ENTRADAS = 200;

// O subtipo da linha que mostra a parte extra de um salário dividido (TASK-0219). Nunca é gravado numa transação.
export const SUBTIPO_EXTRA_DO_SALARIO = "extra_do_salario";
