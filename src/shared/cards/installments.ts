// Parcelas futuras e janela do gráfico de faturas (TASK-0402). Puro: sem banco, sem relógio. O cálculo que soma as
// faturas futuras é este; a tela e a API só o usam.

import { addMonthsClamped } from "../cycle";

// Uma compra parcelada da fatura-base. amountCents é o do banco (negativo na saída); o valor da parcela é o módulo.
export type LinhaParcelada = {
  name: string;
  installmentNumber: number;
  installmentTotal: number;
  amountCents: number;
  // Oculto (gasto de terceiros) não projeta parcela: não entra em nenhum cálculo.
  hidden: boolean;
  // A compra entre as faturas: o estabelecimento (sem a marca da parcela). Sem ela, o nome.
  key?: string;
};

// Uma parcela que o banco já mandou numa fatura futura: mês do fechamento (AAAA-MM), número, total e a compra.
export const chaveDaParcela = (mes: string, numero: number, total: number, compra: string): string =>
  `${mes}|${numero}|${total}|${compra}`;

export type ItemDeParcela = { name: string; installment: number; of: number };

export type FaturaProjetada = {
  cycleKey: string;
  closesOn: string;
  dueOn: string | null;
  totalCents: number;
  items: ItemDeParcela[];
};

export type FaturaBase = { closesOn: string; dueOn: string | null };

// Parcelas que caem nas faturas seguintes à base. Para a parcela k de n na base, as parcelas k+1 … n caem nas faturas
// base+1 … base+(n−k), com o mesmo valor. Fatura j: fecha e vence no mesmo dia da base, j meses depois (preso ao último
// dia do mês). cicloDe diz a chave do ciclo de uma data de fechamento (o calendário do lar, com o padrão por trás).
// A parcela em jaMandadas (chaveDaParcela) entra com o valor que o banco mandou (zero se oculta lá), e não com o da base.
// Duas compras na mesma loja com a mesma parcela dividem a chave: cada uma leva o valor mandado mais perto do dela.
export function projectFutureBills(
  base: FaturaBase | null,
  linhas: readonly LinhaParcelada[],
  cicloDe: (data: string) => string,
  jaMandadas: ReadonlyMap<string, readonly number[]> = new Map(),
): FaturaProjetada[] {
  if (base === null) return [];
  const restantes = new Map([...jaMandadas].map(([chave, valores]) => [chave, [...valores]]));
  const doBanco = (chave: string, valor: number): number => {
    const valores = restantes.get(chave);
    if (!valores?.length) return valor;
    let perto = 0;
    valores.forEach((v, i) => {
      if (Math.abs(v - valor) < Math.abs((valores[perto] ?? 0) - valor)) perto = i;
    });
    return valores.splice(perto, 1)[0] ?? valor;
  };

  const porMes = new Map<number, { totalCents: number; items: ItemDeParcela[] }>();
  for (const linha of linhas) {
    const { installmentNumber: k, installmentTotal: n } = linha;
    if (linha.hidden || !(n > k)) continue;
    const valor = Math.abs(linha.amountCents);
    for (let j = 1; j <= n - k; j++) {
      const grupo = porMes.get(j) ?? { totalCents: 0, items: [] };
      const mes = addMonthsClamped(base.closesOn, j).slice(0, 7);
      grupo.totalCents += doBanco(chaveDaParcela(mes, k + j, n, linha.key ?? linha.name), valor);
      grupo.items.push({ name: linha.name, installment: k + j, of: n });
      porMes.set(j, grupo);
    }
  }

  return [...porMes.keys()]
    .sort((a, b) => a - b)
    .map((j) => {
      const grupo = porMes.get(j);
      const closesOn = addMonthsClamped(base.closesOn, j);
      return {
        cycleKey: cicloDe(closesOn),
        closesOn,
        dueOn: base.dueOn === null ? null : addMonthsClamped(base.dueOn, j),
        totalCents: grupo?.totalCents ?? 0,
        items: (grupo?.items ?? []).sort(
          (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || a.installment - b.installment,
        ),
      };
    });
}

// As 5 posições do gráfico: a selecionada no meio, duas antes e duas depois. Fora da série vira null (posição vazia).
export function billsWindow<T>(bills: readonly T[], selected: number): (T | null)[] {
  return [-2, -1, 0, 1, 2].map((deslocamento) => bills[selected + deslocamento] ?? null);
}
