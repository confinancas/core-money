import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { PixDoMes as Pix } from "../../shared/api/reports";
import { fetchPixDoMes } from "../api/reports";
import { useBreakpoint } from "../app/useBreakpoint";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { ErrorState } from "../components/ui/error-state";
import { GreenTop } from "../components/ui/green-top";
import { HiddenItem } from "../components/ui/hidden-item";
import { Money } from "../components/ui/money";
import { SkeletonCard } from "../components/ui/skeleton";
import { ApiError } from "../lib/api";
import {
  detalheDaLinha,
  periodoDoPix,
  textoForaDosCalculos,
  tituloDoPix,
  voltarDoPix,
} from "./pix-do-mes/view-model";
import { COR_AVISO } from "./relatorio/view-model";

type Estado = { tipo: "carregando" } | { tipo: "erro" } | { tipo: "vazio" } | { tipo: "pronto"; pix: Pix };

// Pix do mês (TASK-1003): todos os Pix do ciclo, do maior para o menor, com os ocultos riscados e fora das somas.
// Celular: uma coluna. Tablet e desktop: totais à esquerda, a lista larga à direita.
export function PixDoMes() {
  const { cycleKey } = useParams();
  const largura = useBreakpoint();
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });

  const carregar = useCallback(async () => {
    setEstado({ tipo: "carregando" });
    try {
      setEstado({ tipo: "pronto", pix: await fetchPixDoMes(cycleKey) });
    } catch (erro) {
      setEstado(
        erro instanceof ApiError && erro.code === "ciclo_indisponivel" ? { tipo: "vazio" } : { tipo: "erro" },
      );
    }
  }, [cycleKey]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const pix = estado.tipo === "pronto" ? estado.pix : null;

  let corpo: ReactNode;
  if (estado.tipo === "carregando") {
    corpo = (
      <div className="flex flex-col gap-4">
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  } else if (estado.tipo === "erro") {
    corpo = <ErrorState title="Não deu para carregar os Pix." onRetry={() => void carregar()} />;
  } else if (estado.tipo === "vazio") {
    corpo = <EmptyState title="Não há Pix para mostrar neste ciclo." />;
  } else {
    corpo = (
      <div
        className="grid items-start gap-4"
        style={largura === "celular" ? undefined : { gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)" }}
      >
        <Totais pix={estado.pix} />
        <Lista pix={estado.pix} />
      </div>
    );
  }

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="detail"
        title={pix ? tituloDoPix(pix.cycle.key) : "Pix do mês"}
        subtitle={pix ? periodoDoPix(pix.cycle) : undefined}
        back={{ to: pix ? voltarDoPix(pix.cycle) : "/relatorio", label: "Voltar" }}
        overlap
      />
      <div className="relative z-10 mx-auto -mt-11 w-full max-w-[1120px] px-4 pb-8 tablet:px-6">{corpo}</div>
    </section>
  );
}

function Totais({ pix }: { pix: Pix }) {
  return (
    <Card className="flex flex-col gap-3">
      <div>
        <p className="text-[12px] font-bold text-ink-2">Total em Pix · {pix.count}</p>
        <p className="text-[24px] font-extrabold" style={{ color: COR_AVISO }}>
          <Money cents={pix.totalCents} />
        </p>
      </div>
      <div>
        <p className="text-[12px] font-bold text-ink-2">Onde aceitava cartão</p>
        <p className="text-[18px] font-extrabold text-ink">
          <Money cents={pix.cardWouldAcceptCents} />
        </p>
      </div>
    </Card>
  );
}

function Lista({ pix }: { pix: Pix }) {
  if (pix.items.length === 0) return <EmptyState title="Nenhum Pix neste ciclo." />;
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[16px] font-extrabold text-ink">Do maior para o menor</h2>
        {pix.hiddenCount > 0 && (
          <span className="text-[12px] font-bold text-ink-2">{textoForaDosCalculos(pix.hiddenCount)}</span>
        )}
      </div>
      <ul className="flex flex-col">
        {pix.items.map((p) => {
          const detalhe = detalheDaLinha(p);
          const linha = (
            <Link
              to={`/pix/${p.id}`}
              className="flex min-h-11 items-center gap-3 py-2 text-inherit no-underline"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-bold">{p.name}</span>
                <span
                  className={detalhe.aceita ? "text-[12px] font-extrabold" : "text-[12px] text-ink-2"}
                  style={detalhe.aceita ? { color: COR_AVISO } : undefined}
                >
                  {detalhe.texto}
                </span>
              </span>
              <Money cents={p.amountCents} struck={p.hidden} className="text-[14px] font-extrabold" />
            </Link>
          );
          return p.hidden ? (
            <li key={p.id} className="py-1">
              <HiddenItem reason="gasto_terceiros">{linha}</HiddenItem>
            </li>
          ) : (
            <li key={p.id} className="border-b border-divider text-ink last:border-b-0">
              {linha}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
