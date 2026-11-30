import { daysInMonth } from "../cycle";

// Vencimento da conta fixa no ciclo (TASK-0406): a data com dia dueDay dentro de [startsOn, endsOn]. A janela tem um
// mês, então há uma só; mês sem esse dia usa o último dia dele. Sem ajuste para dia útil: é uma referência para o aviso.
function nesteMes(anoMes: string, dia: number): string {
  const ano = Number(anoMes.slice(0, 4));
  const mes = Number(anoMes.slice(5, 7));
  return `${anoMes}-${String(Math.min(dia, daysInMonth(ano, mes))).padStart(2, "0")}`;
}

export function dueDateForCycle(dueDay: number, ciclo: { startsOn: string; endsOn: string }): string {
  const doInicio = nesteMes(ciclo.startsOn.slice(0, 7), dueDay);
  if (doInicio >= ciclo.startsOn && doInicio <= ciclo.endsOn) return doInicio;
  const doFim = nesteMes(ciclo.endsOn.slice(0, 7), dueDay);
  // shortcut: ciclo de um mês fecha nas duas pontas; fora disso (ciclo anormal) o fim do ciclo é a referência.
  return doFim >= ciclo.startsOn && doFim <= ciclo.endsOn ? doFim : ciclo.endsOn;
}
