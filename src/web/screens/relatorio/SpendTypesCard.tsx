import { Link, useNavigate } from "react-router";
import type { RelatorioDoCiclo } from "../../../shared/api/reports";
import { SPEND_TYPES } from "../../../shared/spend-types";
import { PlanActualRow } from "../../components/charts/PlanActualRow";
import { StackedBar } from "../../components/charts/StackedBar";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Money } from "../../components/ui/money";
import { MoneyText } from "../../components/ui/money-text";
import { SpendTypeDot } from "../../components/ui/spend-type";
import { diferencaDasContas, diferencaDoTipo, textoDoPlano } from "./view-model";

const dadosDoTipo = (id: string) => SPEND_TYPES.find((t) => t.id === id);

// Bloco 4: planejado × realizado por tipo de gasto, e o botão que leva a ajustar a distribuição.
// Cada tipo (menos Investimentos, que é a sobra da renda e não tem lista) abre a tela Gastos filtrada por ele (TASK-0217).
export function SpendTypesCard({
  tipos,
  cycleKey,
  textoDaIa = null,
}: {
  tipos: RelatorioDoCiclo["spendTypes"];
  cycleKey: string;
  textoDaIa?: string | null;
}) {
  const navegar = useNavigate();
  const semRenda = tipos.every((t) => t.realizedPct === null);
  const planejado = tipos.map((t) => ({
    key: t.type,
    value: t.planPct,
    color: dadosDoTipo(t.type)?.color ?? "#000000",
  }));
  const realizado = tipos.map((t) => ({
    key: t.type,
    value: semRenda ? 0 : t.amountCents,
    color: dadosDoTipo(t.type)?.color ?? "#000000",
  }));
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[16px] font-extrabold text-ink">Tipos de gasto</h2>
        <span className="text-[12px] text-ink-2">planejado vs. realizado</span>
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-[12px] font-bold text-ink-2">Planejado</p>
        <StackedBar segments={planejado} ariaLabel="Planejado por tipo de gasto" />
        <p className="mt-1 text-[12px] font-bold text-ink-2">Realizado</p>
        <StackedBar segments={realizado} ariaLabel="Realizado por tipo de gasto" />
      </div>
      <ul className="flex flex-col gap-3">
        {tipos.map((t) => {
          const dados = dadosDoTipo(t.type);
          const dif = diferencaDoTipo(t.type, t.realizedPct, t.planPct);
          return (
            <li key={t.type} className="flex flex-col gap-1.5">
              {t.type === "investimentos" ? (
                <div className="flex items-center gap-2 text-[14px] font-bold text-ink">
                  <SpendTypeDot type={t.type} />
                  <span className="flex-1">{dados?.label}</span>
                  <Money cents={t.amountCents} />
                </div>
              ) : (
                <Link
                  to={`/gastos/${cycleKey}?tipo=${t.type}`}
                  aria-label={`Ver os gastos de ${dados?.label}`}
                  className="flex min-h-11 items-center gap-2 text-[14px] font-bold text-ink no-underline"
                >
                  <SpendTypeDot type={t.type} />
                  <span className="flex-1">{dados?.label}</span>
                  <Money cents={t.amountCents} />
                  <span aria-hidden="true" className="text-ink-2">
                    ›
                  </span>
                </Link>
              )}
              <PlanActualRow
                color={dados?.color ?? "#000000"}
                planPct={t.planPct}
                realizedPct={t.realizedPct}
                ariaLabel={`${dados?.label}: ${textoDoPlano(t.planPct, t.realizedPct)}`}
              />
              <p className="flex items-center gap-2 text-[12px] text-ink-2">
                <span>{textoDoPlano(t.planPct, t.realizedPct)}</span>
                {dif && (
                  <span
                    className={dif.negrito ? "font-extrabold" : "font-semibold"}
                    style={{ color: dif.cor }}
                  >
                    {dif.texto}
                  </span>
                )}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-[11px] text-ink-2">Traço escuro = planejado · barra cheia = 50% da renda</p>
      {textoDaIa && (
        <p className="text-[13px]" style={{ color: "#5C6B64" }}>
          <MoneyText texto={textoDaIa} />
        </p>
      )}
      <Button variant="secondary" onClick={() => navegar("/configuracoes/tipos-de-gasto")}>
        Ajustar distribuição
      </Button>
    </Card>
  );
}

// Bloco 4a: previsto × real das contas fixas.
export function FixedBillsCard({ contas }: { contas: NonNullable<RelatorioDoCiclo["fixedBills"]> }) {
  const dif = diferencaDasContas(contas.projectedCents, contas.actualCents);
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[16px] font-extrabold text-ink">Contas fixas</h2>
        <span className="text-[12px] text-ink-2">previsto vs. real</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <p className="text-[12px] font-bold text-ink-2">Previsto</p>
          <p className="text-[18px] font-extrabold text-ink">
            <Money cents={contas.projectedCents} />
          </p>
        </div>
        <div>
          <p className="text-[12px] font-bold text-ink-2">Real</p>
          <p className="text-[18px] font-extrabold text-ink">
            <Money cents={contas.actualCents} />
          </p>
        </div>
      </div>
      <p className="text-[13px] font-bold" style={{ color: dif.cor }}>
        <MoneyText texto={dif.texto} />
      </p>
      <p className="text-[12px] text-ink-2">
        A previsão veio do que foi pago no mês anterior e serviu para calcular a meta.
      </p>
      <ul>
        {contas.items.map((i) => (
          <li
            key={i.id}
            className="flex items-center gap-2 border-b border-divider py-2 text-[14px] last:border-b-0"
          >
            <span className="flex-1 font-bold text-ink">{i.name}</span>
            <Money cents={i.actualCents} className="font-extrabold text-ink" />
            <Money cents={i.projectedCents} className="text-[12px] text-ink-2" />
          </li>
        ))}
      </ul>
    </Card>
  );
}
