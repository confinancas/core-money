// Mês com que o banco chama a fatura (AAAA-MM): o do vencimento, e não o do ciclo do lar. A fatura que fecha em 05/12
// e vence em 15/12 é "dezembro" no app do banco; os cálculos continuam pelo ciclo (cycleKey).
// shortcut: sem vencimento conhecido, usa o mês do fechamento, que erra em cartão que fecha num mês e vence no outro.
export function mesDaFatura(fatura: { dueOn: string | null; closesOn: string }): string {
  return (fatura.dueOn ?? fatura.closesOn).slice(0, 7);
}
