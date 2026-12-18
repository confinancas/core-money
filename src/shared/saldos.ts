// Saldo em conta (TASK-0225): o total das contas correntes, o que está guardado, e as transferências que tiram uma
// conta do cheque especial com o dinheiro parado em outra. Valores em centavos.

export type TipoDeConta = "corrente" | "poupanca" | "caixinha";

export type ContaComSaldo = {
  id: string;
  bankName: string;
  bankColor: string | null;
  connectionLabel: string;
  kind: TipoDeConta;
  name: string;
  balanceCents: number;
  overdraftCents: number;
  balanceAt: string;
};

export type Transferencia = { deId: string; paraId: string; cents: number };

export type ResumoDosSaldos = {
  // Contas correntes, já sem o cheque especial usado.
  saldoCents: number;
  // Poupança e caixinhas.
  guardadoCents: number;
  chequeCents: number;
  transferencias: Transferencia[];
  // O cheque especial que as outras contas não cobrem.
  restanteCents: number;
};

// Abaixo disso, a sobra de uma conta não vira sugestão de transferência.
export const SOBRA_MINIMA_CENTS = 1000;

// O Inter manda o saldo negativo; outros bancos mandam o uso do limite à parte. O maior dos dois evita contar duas vezes.
export const chequeEspecialDe = (conta: ContaComSaldo): number =>
  conta.kind === "corrente" ? Math.max(conta.overdraftCents, -Math.min(conta.balanceCents, 0)) : 0;

const livreDe = (conta: ContaComSaldo): number =>
  chequeEspecialDe(conta) > 0 ? 0 : Math.max(conta.balanceCents, 0);

// Tirar da corrente antes: a poupança e a caixinha perdem rendimento.
const ORDEM: Record<TipoDeConta, number> = { corrente: 0, poupanca: 1, caixinha: 2 };

export function resumoDosSaldos(contas: readonly ContaComSaldo[]): ResumoDosSaldos {
  const fontes = contas
    .filter((conta) => livreDe(conta) >= SOBRA_MINIMA_CENTS)
    .map((conta) => ({ conta, sobra: livreDe(conta) }))
    .sort((a, b) => ORDEM[a.conta.kind] - ORDEM[b.conta.kind] || b.sobra - a.sobra);
  const devedoras = contas
    .filter((conta) => chequeEspecialDe(conta) > 0)
    .sort((a, b) => chequeEspecialDe(b) - chequeEspecialDe(a));
  const transferencias: Transferencia[] = [];
  let restanteCents = 0;
  for (const para of devedoras) {
    let falta = chequeEspecialDe(para);
    for (const fonte of fontes) {
      if (falta === 0) break;
      if (fonte.sobra < SOBRA_MINIMA_CENTS) continue;
      const cents = Math.min(falta, fonte.sobra);
      // O resto miúdo de uma dívida que já recebeu transferência fica como está: não vale outra transferência.
      if (cents < SOBRA_MINIMA_CENTS && falta < chequeEspecialDe(para)) break;
      transferencias.push({ deId: fonte.conta.id, paraId: para.id, cents });
      fonte.sobra -= cents;
      falta -= cents;
    }
    restanteCents += falta;
  }
  return {
    // A mesma conta do "Quanto depositar": saldo positivo menos o cheque especial.
    saldoCents: contas
      .filter((conta) => conta.kind === "corrente")
      .reduce((soma, conta) => soma + Math.max(conta.balanceCents, 0) - chequeEspecialDe(conta), 0),
    guardadoCents: contas
      .filter((conta) => conta.kind !== "corrente")
      .reduce((soma, conta) => soma + Math.max(conta.balanceCents, 0), 0),
    chequeCents: devedoras.reduce((soma, conta) => soma + chequeEspecialDe(conta), 0),
    transferencias,
    restanteCents,
  };
}

// "Inter", "Poupança Bradesco", "Caixinha Viagem · Nubank". Nome repetido (os dois no Nubank) leva o rótulo da conexão.
export function nomesDasContas(contas: readonly ContaComSaldo[]): Map<string, string> {
  const base = (conta: ContaComSaldo): string =>
    conta.kind === "corrente"
      ? conta.bankName
      : conta.kind === "poupanca"
        ? `Poupança ${conta.bankName}`
        : `${conta.name} · ${conta.bankName}`;
  const vezes = new Map<string, number>();
  for (const conta of contas) vezes.set(base(conta), (vezes.get(base(conta)) ?? 0) + 1);
  return new Map(
    contas.map((conta) => [
      conta.id,
      (vezes.get(base(conta)) ?? 0) > 1 ? `${base(conta)} (${conta.connectionLabel})` : base(conta),
    ]),
  );
}
