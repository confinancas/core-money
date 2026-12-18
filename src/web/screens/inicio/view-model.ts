import type { RespostaDoInicio } from "../../../shared/api/home";
import { addDays, cycleLabel, daysBetween } from "../../../shared/cycle";
import type { CycleSummary } from "../../../shared/cycle-summary";
import { formatDayMonth, monthNamePt, weekdayPt } from "../../../shared/format/dates";
import { formatMoney } from "../../../shared/money";
import { linhaDeDetalhe } from "../../../shared/para-categorizar";
import { nomesDasContas, resumoDosSaldos } from "../../../shared/saldos";
import { SPEND_TYPE_DEFS } from "../../../shared/spend-types";
import type { RespostaDaFila } from "../../api/categorization";
import { withQueueParam } from "../../hooks/useQueueNavigation";

// Os textos e os estados do Início (TASK-0401), todos puros: a tela só desenha o que sai daqui. Os valores em reais vão
// dentro dos textos ("de 10.769,66 · 60%"), e o MoneyText os separa para o olho borrar.

export const COR_DO_ARCO = "#0E9A63";
export const COR_DO_ESTOURO = "#E5484D";

export type PilulaDeRitmo = { texto: string; cor: string };

export type ModeloDoInicio = {
  eyebrow: string;
  titulo: string;
  anel: { gasto: string; limite: string; pct: number | null; preenchimento: number; estourou: boolean };
  ritmo: { pilula: PilulaDeRitmo | null; texto: string };
  metas: {
    meta: string;
    calculadaEm: string | null;
    podeGastar: string;
    diferenca: PilulaDeRitmo | null;
    emFalta: boolean;
  };
  negativo: string | null;
  fila: {
    total: number;
    pix: string | null;
    linhas: { id: string; titulo: string; detalhe: string; valor: string; caminho: string }[];
    link: string;
  } | null;
  limite: {
    valor: string | null;
    segmentos: { key: string; value: number; color: string }[];
    texto: string;
  };
  fechamentos: {
    restantes: string;
    hoje: { pos: number; rotulo: string };
    fim: string;
    pontos: { cardId: string; label: string; data: string; pos: number; fechou: boolean }[];
  } | null;
  proximoCiclo: { valor: string; texto: string } | null;
  deposito: { tipo: "falta" | "sobra" | "concluido"; titulo: string; valor: string | null };
  renda: { titulo: string; valor: string | null };
  // Saldo em conta (TASK-0225): nulo sem conta corrente, poupança ou caixinha conectada.
  saldo: {
    cents: number;
    guardadoCents: number;
    chequeCents: number;
    // O asterisco: sair do cheque especial (ou diminuir) com o dinheiro parado em outra conta.
    nota: { sai: boolean; cents: number; quantas: number; unica: { de: string; para: string } | null } | null;
  } | null;
  insight: { texto: string; alerta: boolean } | null;
  categorias: {
    id: string | null;
    nome: string;
    valor: string;
    largura: number;
    maior: boolean;
    filhas: { id: string; nome: string; texto: string }[];
  }[];
  atualizacao: { texto: string; bancos: string; falhas: { id: string; texto: string }[] };
  semBancos: boolean;
};

const mesAnterior = (s: CycleSummary): string | null =>
  s.prevCycleKey === null ? null : monthNamePt(s.prevCycleKey);

const dm = formatDayMonth;
const pctDe = (parte: number, todo: number): number => Math.round((parte * 100) / todo);

export function pilulaDeRitmo(delta: number): PilulaDeRitmo {
  if (delta > 0) return { texto: `+${delta}%`, cor: "#C27400" };
  return { texto: delta < 0 ? `−${Math.abs(delta)}%` : "0%", cor: "#0A7D50" };
}

export function textoDeRestantes(hoje: string, fim: string): string {
  const dias = daysBetween(hoje, fim);
  if (dias <= 0) return "Último dia do ciclo";
  return dias === 1 ? "1 dia restante" : `${dias} dias restantes`;
}

const formatoHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const formatoDia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

// "Atualizado hoje às 06:12", "ontem" ou "em 09/10": horário de São Paulo.
export function textoDeAtualizacao(isoAt: string, hoje: string): string {
  const instante = new Date(isoAt);
  const dia = formatoDia.format(instante);
  const quando = dia === hoje ? "hoje" : dia === addDays(hoje, -1) ? "ontem" : `em ${dm(dia)}`;
  return `Atualizado ${quando} às ${formatoHora.format(instante)}`;
}

export function buildHomeViewModel(
  s: CycleSummary,
  h: RespostaDoInicio,
  q: RespostaDaFila | null,
): ModeloDoInicio {
  const hoje = s.today;
  const limite = s.spendLimitCents;
  const pct = s.spentPct;
  const anterior = mesAnterior(s);
  const faixa = `ciclo ${dm(s.cycle.startsOn)} – ${dm(s.cycle.endsOn)}`;
  const emFalta = (s.shortfallCents ?? 0) > 0;

  let pilula: PilulaDeRitmo | null = null;
  let textoDoRitmo = `Primeiro ciclo, ainda sem comparação · ${faixa}`;
  if (s.pace !== null && s.pace.prevCycleKey !== null) {
    if (s.pace.deltaPct !== null) pilula = pilulaDeRitmo(s.pace.deltaPct);
    textoDoRitmo = `vs. ${formatMoney(s.pace.prevSameDaySpentCents)} no dia ${s.cycle.dayIndex} de ${(anterior ?? "").toLowerCase()} · ${faixa}`;
  }

  const diff = s.canSpendDiffCents;
  const fila =
    q !== null && q.counts.todos > 0
      ? {
          total: q.counts.todos,
          pix:
            q.counts.pix === 0
              ? null
              : `${q.counts.pix === 1 ? "1 é Pix" : `${q.counts.pix} são Pix`}: o banco não diz o que foi, então só vocês sabem.`,
          linhas: q.items.slice(0, 4).map((i) => ({
            id: i.transactionId,
            titulo: i.title,
            detalhe: linhaDeDetalhe({
              dataLocal: i.localDate,
              hoje,
              movement: i.movement,
              cartao: i.kind === "cartao",
              banco: i.institutionName,
            }),
            valor: formatMoney(Math.abs(i.amountCents)),
            caminho: withQueueParam(i.detailPath),
          })),
          link: `Categorizar as ${q.counts.todos}`,
        }
      : null;

  const textoDoLimite =
    limite === null || s.limitPct === null
      ? "Ainda sem salário nos ciclos anteriores: o limite sai dele. Cadastre em Renda › Renda fixa."
      : `${s.limitPct}% do salário de vocês: fixos, conforto, educação, extras e prazeres. Metas e Investimentos ficam fora. Conta faturas que fecham até ${dm(s.cycle.endsOn)} + Pix e débitos do ciclo.`;

  const total = Math.max(1, daysBetween(s.cycle.startsOn, s.cycle.endsOn));
  const pos = (data: string) => Math.min(1, Math.max(0, daysBetween(s.cycle.startsOn, data) / total));
  const fechamentos =
    h.closings.length === 0
      ? null
      : {
          restantes: textoDeRestantes(hoje, s.cycle.endsOn),
          hoje: { pos: pos(hoje), rotulo: `hoje · ${dm(hoje)}` },
          fim: `fim · ${dm(s.cycle.endsOn)}`,
          pontos: h.closings.map((c) => ({
            cardId: c.cardId,
            label: c.label,
            data: dm(c.closesOn),
            pos: pos(c.closesOn),
            fechou: c.closesOn <= hoje,
          })),
        };

  const nome = s.cycle.label;
  const d = s.deposit;
  const deposito: ModeloDoInicio["deposito"] =
    d?.balanceClosedAt != null
      ? { tipo: "concluido", titulo: `Balanço de ${nome.toLowerCase()} concluído`, valor: null }
      : d !== null && d.neededCents <= 0
        ? { tipo: "sobra", titulo: "Sobra nas contas", valor: formatMoney(Math.abs(d.neededCents)) }
        : { tipo: "falta", titulo: "Falta depositar", valor: formatMoney(d?.neededCents ?? 0) };

  const resumo = resumoDosSaldos(h.accounts);
  const nomes = nomesDasContas(h.accounts);
  const [primeira] = resumo.transferencias;
  const saldo: ModeloDoInicio["saldo"] =
    h.accounts.length === 0
      ? null
      : {
          cents: resumo.saldoCents,
          guardadoCents: resumo.guardadoCents,
          chequeCents: resumo.chequeCents,
          nota: primeira
            ? {
                sai: resumo.restanteCents === 0,
                cents: resumo.transferencias.reduce((soma, t) => soma + t.cents, 0),
                quantas: resumo.transferencias.length,
                unica:
                  resumo.transferencias.length === 1
                    ? { de: nomes.get(primeira.deId) ?? "", para: nomes.get(primeira.paraId) ?? "" }
                    : null,
              }
            : null,
        };

  const maior = h.categories[0]?.amountCents ?? 0;

  return {
    eyebrow: `${weekdayPt(hoje)}, ${dm(hoje)} · dia ${s.cycle.dayIndex} de ${s.cycle.totalDays}`,
    titulo: cycleLabel(s.cycle.key),
    anel: {
      gasto: formatMoney(s.spentCents),
      limite:
        limite === null
          ? "Sem limite neste ciclo"
          : `de ${formatMoney(limite)}${pct === null ? "" : ` · ${pct}%`}`,
      pct,
      preenchimento: limite === null || pct === null ? 0 : Math.min(pct, 100),
      estourou: pct !== null && pct > 100,
    },
    ritmo: { pilula, texto: textoDoRitmo },
    metas: {
      meta: limite === null || s.dailyTargetCents === null ? "—" : formatMoney(s.dailyTargetCents),
      calculadaEm:
        limite === null || s.targetComputedOn === null ? null : `Calculada em ${dm(s.targetComputedOn)}`,
      podeGastar: limite === null || s.canSpendTodayCents === null ? "—" : formatMoney(s.canSpendTodayCents),
      diferenca:
        diff === null ? null : { texto: formatMoney(diff, "always"), cor: diff < 0 ? "#C27400" : "#0A7D50" },
      emFalta,
    },
    negativo: emFalta
      ? `Faturas e contas deste ciclo passam do limite em ${formatMoney(s.shortfallCents ?? 0)}.`
      : null,
    fila,
    limite: {
      valor: limite === null ? null : formatMoney(limite),
      segmentos: SPEND_TYPE_DEFS.filter((t) => t.id in h.limitSplit).map((t) => ({
        key: t.id,
        value: h.limitSplit[t.id as keyof typeof h.limitSplit],
        color: t.color,
      })),
      texto: textoDoLimite,
    },
    fechamentos,
    proximoCiclo:
      h.nextCycle.committedCents > 0
        ? {
            valor: formatMoney(h.nextCycle.committedCents),
            texto: `Compras e parcelas que fecham entre ${dm(h.nextCycle.startsOn)} e ${dm(h.nextCycle.endsOn)}.`,
          }
        : null,
    deposito,
    renda: {
      titulo: "Salário no limite",
      valor: s.prevIncomeCents === null ? null : formatMoney(s.prevIncomeCents),
    },
    saldo,
    insight: h.insight ? { texto: h.insight.text, alerta: h.insight.alert } : null,
    categorias: h.categories.map((c) => ({
      id: c.id,
      nome: c.name,
      valor: formatMoney(c.amountCents),
      largura: maior === 0 ? 0 : (c.amountCents / maior) * 100,
      maior: c.amountCents === maior,
      filhas: c.children.map((f) => ({
        id: f.id,
        nome: f.name,
        texto: `${formatMoney(f.amountCents)} · ${pctDe(f.amountCents, c.amountCents)}%`,
      })),
    })),
    atualizacao: {
      texto: h.lastSync === null ? "Ainda sem atualização" : textoDeAtualizacao(h.lastSync.at, hoje),
      bancos: h.lastSync === null ? "" : h.lastSync.banks.join(" · "),
      falhas: h.failedBanks.map((b) => ({ id: b.id, texto: `${b.name} não atualizou` })),
    },
    semBancos: !h.hasBanks,
  };
}
