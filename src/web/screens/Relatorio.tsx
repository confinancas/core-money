import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { RelatorioDoCiclo } from "../../shared/api/reports";
import type { CycleSummary } from "../../shared/cycle-summary";
import { formatDayMonth } from "../../shared/format/dates";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { fetchRelatorio } from "../api/reports";
import { useBreakpoint } from "../app/useBreakpoint";
import { IconeSetaDireita } from "../components/icons";
import { EmptyState } from "../components/ui/empty-state";
import { ErrorState } from "../components/ui/error-state";
import { GreenTop } from "../components/ui/green-top";
import { EyeToggle } from "../components/ui/hide-values";
import { SkeletonCard } from "../components/ui/skeleton";
import { TopIconButton } from "../components/ui/top-icon-button";
import { ApiError, apiFetch } from "../lib/api";
import { CardsYearCard } from "./relatorio/CardsYearCard";
import { CategoryCompareCard } from "./relatorio/CategoryCompareCard";
import { ChannelsCard } from "./relatorio/ChannelsCard";
import { ReviewLink } from "./relatorio/ReviewLink";
import { FixedBillsCard, SpendTypesCard } from "./relatorio/SpendTypesCard";
import { SummaryCard } from "./relatorio/SummaryCard";
import { TotalsCard } from "./relatorio/TotalsCard";
import { periodoDoCiclo, tituloDoMes, totaisDoModelo } from "./relatorio/view-model";

type Estado =
  | { tipo: "carregando" }
  | { tipo: "erro" }
  | { tipo: "vazio"; fechaEm: string | null }
  | { tipo: "pronto"; relatorio: RelatorioDoCiclo };

const nomeDoMes = (key: string, anoAtual: number): string => tituloDoMes(key, anoAtual);

// Relatório mensal (TASK-1001): só ciclos fechados, o último por padrão, com as setas entre ciclos. Celular: uma
// coluna. Tablet: totais, tipos e contas | canais, comparativo, cartões e revisar. Desktop: três colunas.
export function Relatorio() {
  const navegar = useNavigate();
  const largura = useBreakpoint();
  const { cycleKey } = useParams();
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });

  const carregar = useCallback(async () => {
    setEstado({ tipo: "carregando" });
    try {
      setEstado({ tipo: "pronto", relatorio: await fetchRelatorio(cycleKey) });
    } catch (erro) {
      if (erro instanceof ApiError && erro.code === "ciclo_indisponivel" && cycleKey !== undefined) {
        // Chave inválida ou de ciclo sem relatório na URL: vai para o último fechado.
        navegar("/relatorio", { replace: true });
      } else if (erro instanceof ApiError && erro.code === "ciclo_indisponivel") {
        // O estado vazio diz quando o ciclo atual fecha; se a leitura falhar, o texto segue sem a data.
        const fechaEm = await apiFetch<CycleSummary>("/api/cycle/summary")
          .then((r) => r.cycle.endsOn)
          .catch(() => null);
        setEstado({ tipo: "vazio", fechaEm });
      } else {
        setEstado({ tipo: "erro" });
      }
    }
  }, [cycleKey, navegar]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const anoAtual = Number(todayInSaoPaulo().slice(0, 4));
  const r = estado.tipo === "pronto" ? estado.relatorio : null;

  const topo = (
    <GreenTop
      variant="tab"
      eyebrow={r ? periodoDoCiclo(r.cycle) : undefined}
      title={r ? nomeDoMes(r.cycle.key, anoAtual) : "Relatório"}
      actions={<EyeToggle />}
      overlap
    >
      <div className="mt-2 flex items-center justify-between gap-3 desktop:mx-auto desktop:max-w-[760px]">
        <TopIconButton
          label="Mês anterior"
          icon={
            <span className="inline-flex rotate-180">
              <IconeSetaDireita />
            </span>
          }
          disabled={!r?.prevCycleKey}
          onClick={() => r?.prevCycleKey && navegar(`/relatorio/${r.prevCycleKey}`)}
        />
        <span className="text-[12px] font-extrabold uppercase tracking-[1.2px] text-white/82">
          Relatório mensal
        </span>
        <TopIconButton
          label="Próximo mês"
          icon={<IconeSetaDireita />}
          disabled={!r?.nextCycleKey}
          onClick={() => r?.nextCycleKey && navegar(`/relatorio/${r.nextCycleKey}`)}
        />
      </div>
    </GreenTop>
  );

  let corpo: ReactNode;
  if (estado.tipo === "carregando") {
    corpo = (
      <div className="flex flex-col gap-4">
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  } else if (estado.tipo === "erro") {
    corpo = <ErrorState title="Não deu para carregar o relatório." onRetry={() => void carregar()} />;
  } else if (estado.tipo === "vazio") {
    corpo = (
      <EmptyState
        title={
          estado.fechaEm
            ? `O primeiro relatório aparece quando o ciclo atual fechar, em ${formatDayMonth(estado.fechaEm)}.`
            : "O primeiro relatório aparece quando o ciclo atual fechar."
        }
      />
    );
  } else {
    const rel = estado.relatorio;
    const mes = nomeDoMes(rel.cycle.key, anoAtual);
    const mesAnterior = rel.prevCycleKey ? nomeDoMes(rel.prevCycleKey, anoAtual) : null;
    const blocos: Record<string, ReactNode> = {
      totais: <TotalsCard totais={totaisDoModelo(rel.totals)} />,
      resumo: rel.aiSummary ? <SummaryCard texto={rel.aiSummary.text} /> : null,
      tipos: (
        <SpendTypesCard
          tipos={rel.spendTypes}
          cycleKey={rel.cycle.key}
          textoDaIa={rel.aiSummary?.typesText ?? null}
        />
      ),
      contas: rel.fixedBills ? <FixedBillsCard contas={rel.fixedBills} /> : null,
      canais: <ChannelsCard canais={rel.channels} topPix={rel.topPix} cycleKey={rel.cycle.key} />,
      comparativo:
        rel.categories.length > 0 ? (
          <CategoryCompareCard
            categorias={rel.categories}
            mes={mes}
            mesAnterior={mesAnterior}
            ano={Number(rel.cycle.key.slice(0, 4))}
          />
        ) : null,
      cartoes:
        rel.cardsYear.cards.length > 0 ? (
          <CardsYearCard ano={rel.cardsYear} cycleKey={rel.cycle.key} />
        ) : null,
      revisar: <ReviewLink n={rel.toReviewCount} />,
    };
    const colunas: string[][] =
      largura === "desktop"
        ? [["totais", "resumo", "tipos", "contas"], ["canais"], ["comparativo", "cartoes", "revisar"]]
        : largura === "tablet"
          ? [
              ["totais", "resumo", "tipos", "contas"],
              ["canais", "comparativo", "cartoes", "revisar"],
            ]
          : [["totais", "resumo", "tipos", "contas", "canais", "comparativo", "cartoes", "revisar"]];
    corpo = (
      <div
        className="grid grid-cols-1 items-start gap-4"
        style={{ gridTemplateColumns: `repeat(${colunas.length}, minmax(0, 1fr))` }}
      >
        {colunas.map((chaves) => (
          <div key={chaves.join("-")} className="flex min-w-0 flex-col gap-4">
            {chaves.map((k) => (
              <div key={k} className="contents">
                {blocos[k]}
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      {topo}
      <div className="relative z-10 mx-auto -mt-11 w-full max-w-[1120px] px-4 pb-8 tablet:px-6">{corpo}</div>
    </section>
  );
}
