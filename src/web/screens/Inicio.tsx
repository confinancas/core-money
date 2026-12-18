import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { type DadosDoInicio, fetchInicio } from "../api/home";
import { useBreakpoint } from "../app/useBreakpoint";
import { IconeSino } from "../components/icons";
import { ErrorState } from "../components/ui/error-state";
import { GreenTop } from "../components/ui/green-top";
import { EyeToggle } from "../components/ui/hide-values";
import { SkeletonCard } from "../components/ui/skeleton";
import { TopIconButton } from "../components/ui/top-icon-button";
import { CartaoAtivarAvisos } from "../push/CartaoAtivarAvisos";
import {
  CategoriesCard,
  ClosingsCard,
  DepositIncomeTiles,
  InsightCard,
  LimitCard,
  NegativeCard,
  NextCycleCard,
  NoBanksCard,
  PaceBalloon,
  QueueCard,
  SaldoCard,
  SyncFooter,
  TargetTiles,
} from "./inicio/blocos";
import { CycleRing } from "./inicio/CycleRing";
import { buildHomeViewModel } from "./inicio/view-model";
import { rotuloDoSino, useUnreadCount } from "./notificacoes/useUnreadCount";

// Início (TASK-0401): resumo do ciclo (0804), fila (0304) e /api/home, as três em paralelo. Celular: uma coluna na
// ordem dos blocos. Tablet: 4a, 5, 6, 7 e 7a | 8 a 11. Desktop: 4a e 5 | 6, 7, 7a e 8 | 9 a 11.
export function Inicio() {
  const navigate = useNavigate();
  const largura = useBreakpoint();
  const { count } = useUnreadCount();
  const [dados, setDados] = useState<DadosDoInicio | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [recarregando, setRecarregando] = useState(false);

  const carregar = useCallback(async (relendo: boolean) => {
    setFalhou(false);
    if (relendo) setRecarregando(true);
    else setDados(null);
    try {
      setDados(await fetchInicio());
    } catch {
      setFalhou(true);
    } finally {
      setRecarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar(false);
  }, [carregar]);

  const m = dados ? buildHomeViewModel(dados.summary, dados.home, dados.queue) : null;

  const topo = (
    <GreenTop
      variant="tab"
      eyebrow={m?.eyebrow}
      title={m?.titulo ?? "Início"}
      actions={
        <>
          <EyeToggle />
          <TopIconButton label={rotuloDoSino(count)} icon={<IconeSino />} to="/notificacoes" />
        </>
      }
      overlap
    >
      {m && !m.semBancos && (
        <div className="mt-2 grid grid-cols-1 gap-3 desktop:mx-auto desktop:max-w-[760px]">
          <CycleRing anel={m.anel} />
          <PaceBalloon ritmo={m.ritmo} />
          <TargetTiles metas={m.metas} />
        </div>
      )}
    </GreenTop>
  );

  let corpo: ReactNode;
  if (m === null || dados === null) {
    corpo = falhou ? (
      <ErrorState title="Não deu para carregar o Início." onRetry={() => void carregar(false)} />
    ) : (
      <div className="flex flex-col gap-4">
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  } else if (m.semBancos) {
    corpo = <NoBanksCard aoConectar={() => navigate("/configuracoes/bancos/conectar")} />;
  } else {
    const blocos: Record<string, ReactNode> = {
      neg: m.negativo ? <NegativeCard texto={m.negativo} /> : null,
      fila: m.fila ? <QueueCard fila={m.fila} /> : null,
      avisos: <CartaoAtivarAvisos />,
      limite: <LimitCard limite={m.limite} />,
      fech: m.fechamentos ? <ClosingsCard f={m.fechamentos} /> : null,
      prox: m.proximoCiclo ? <NextCycleCard p={m.proximoCiclo} /> : null,
      saldo: m.saldo ? <SaldoCard saldo={m.saldo} /> : null,
      dep: <DepositIncomeTiles deposito={m.deposito} renda={m.renda} />,
      insight: m.insight ? <InsightCard texto={m.insight.texto} alerta={m.insight.alerta} /> : null,
      cats: m.categorias.length > 0 ? <CategoriesCard categorias={m.categorias} /> : null,
      sync: (
        <SyncFooter a={m.atualizacao} carregando={recarregando} aoRecarregar={() => void carregar(true)} />
      ),
    };
    const colunas: string[][] =
      largura === "desktop"
        ? [
            ["neg", "fila", "avisos"],
            ["limite", "fech", "prox", "saldo", "dep"],
            ["insight", "cats", "sync"],
          ]
        : largura === "tablet"
          ? [
              ["neg", "fila", "avisos", "limite", "fech", "prox"],
              ["saldo", "dep", "insight", "cats", "sync"],
            ]
          : [["neg", "fila", "avisos", "limite", "fech", "prox", "saldo", "dep", "insight", "cats", "sync"]];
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
