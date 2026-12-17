// Conexão, banco e conta internos das despesas lançadas à mão (TASK-0223): os três têm este id, um por lar.
export const idDoManual = (householdId: string): string => `manual:${householdId}`;

// O mesmo id em SQL, para as leituras que não podem ver o banco interno. `lar`: a coluna com o id do lar.
export const idDoManualSql = (lar: string): string => `'manual:' || ${lar}`;
