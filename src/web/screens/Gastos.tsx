import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { CARTAO_CONTA, type Gastos as Resposta } from "../../shared/api/reports";
import { todayInSaoPaulo } from "../../shared/cycle";
import { SPEND_TYPES } from "../../shared/spend-types";
import { fetchGastos } from "../api/reports";
import { IconeSetaDireita } from "../components/icons";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { ErrorState } from "../components/ui/error-state";
import { GreenTop } from "../components/ui/green-top";
import { Money } from "../components/ui/money";
import { SkeletonCard } from "../components/ui/skeleton";
import { SpendTypeDot } from "../components/ui/spend-type";
import { TopIconButton } from "../components/ui/top-icon-button";
import { ApiError } from "../lib/api";
import { NovaDespesa } from "./gastos/NovaDespesa";
import {
  buscaCom,
  detalheDoGasto,
  type Filtros,
  filtrosDaBusca,
  periodoDosGastos,
  rotuloDaCategoria,
  temFiltro,
  textoDaQuantidade,
  textoDoCorte,
} from "./gastos/view-model";
import { tituloDoMes } from "./relatorio/view-model";

type Estado =
  | { tipo: "carregando" }
  | { tipo: "erro" }
  | { tipo: "vazio" }
  | { tipo: "pronto"; gastos: Resposta };

const TIPOS = SPEND_TYPES.filter((t) => t.id !== "investimentos");

// Gastos (TASK-0217): tudo o que saiu no ciclo (cartões, Pix, boleto, débito), com filtros de tipo, categoria e cartão
// na URL, e as setas para o mês anterior e o próximo. Os filtros seguem na troca de mês.
export function Gastos() {
  const { cycleKey = "atual" } = useParams();
  const [busca] = useSearchParams();
  const localizacao = useLocation();
  const navegar = useNavigate();
  const filtros = filtrosDaBusca(busca);
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });
  const [buscando, setBuscando] = useState(true);
  const [tentativa, setTentativa] = useState(0);
  // ?lancar=<renda em dólar> abre o formulário com ela escolhida (o atalho do cartão da renda, TASK-0223).
  const rendaDoAtalho = busca.get("lancar");
  const [lancando, setLancando] = useState(rendaDoAtalho !== null);
  const { tipo, categoria, cartao } = filtros;
  // Decidido na entrada: a troca de mês e de filtro (replace) dá chave nova à entrada, e a seta não pode sair do app.
  const temHistorico = useRef(localizacao.key !== "default").current;

  // Com dados na tela, a nova busca não volta ao esqueleto (os filtros ficam montados, com o foco); a resposta de uma
  // busca já trocada é descartada. tentativa: o "tentar de novo" do erro.
  useEffect(() => {
    void tentativa;
    let ativa = true;
    setBuscando(true);
    fetchGastos(cycleKey, { tipo, categoria, cartao })
      .then((gastos) => {
        if (ativa) setEstado({ tipo: "pronto", gastos });
      })
      .catch((erro: unknown) => {
        if (!ativa) return;
        setEstado(
          erro instanceof ApiError && erro.code === "ciclo_indisponivel"
            ? { tipo: "vazio" }
            : { tipo: "erro" },
        );
      })
      .finally(() => {
        if (ativa) setBuscando(false);
      });
    return () => {
      ativa = false;
    };
  }, [cycleKey, tipo, categoria, cartao, tentativa]);

  const g = estado.tipo === "pronto" ? estado.gastos : null;
  // Troca de mês e de filtro substituem a entrada: a seta de voltar leva a quem abriu a tela.
  const irPara = (chave: string, novaBusca: string) =>
    navegar(`/gastos/${chave}${novaBusca}`, { replace: true });
  const mudarFiltro = (chave: keyof Filtros, valor: string | null) =>
    irPara(g?.cycle.key ?? cycleKey, buscaCom(filtros, chave, valor));

  const hoje = todayInSaoPaulo();
  const botaoDeLancar = (
    <Button full onClick={() => setLancando(true)}>
      Lançar despesa
    </Button>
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
    corpo = (
      <ErrorState
        title="Não deu para carregar os gastos."
        onRetry={() => {
          setEstado({ tipo: "carregando" });
          setTentativa((n) => n + 1);
        }}
      />
    );
  } else if (estado.tipo === "vazio") {
    corpo = (
      <EmptyState
        title="Não há gastos para mostrar neste mês."
        action={
          <div className="flex flex-col gap-2">
            {!lancando && botaoDeLancar}
            <Button variant="secondary" onClick={() => irPara("atual", "")}>
              Ver os gastos do mês atual
            </Button>
          </div>
        }
      />
    );
  } else {
    corpo = (
      <div
        aria-busy={buscando}
        className="grid grid-cols-1 items-start gap-4 tablet:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
      >
        <PainelDeFiltros
          gastos={estado.gastos}
          filtros={filtros}
          aoMudar={mudarFiltro}
          aoLimpar={() => irPara(estado.gastos.cycle.key, "")}
          acao={lancando ? null : botaoDeLancar}
        />
        <Lista gastos={estado.gastos} />
      </div>
    );
  }

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="detail"
        title={g ? `Gastos de ${tituloDoMes(g.cycle.key, Number(hoje.slice(0, 4)))}` : "Gastos"}
        subtitle={g ? periodoDosGastos(g.cycle) : undefined}
        back={{ to: "/relatorio", label: "Voltar", aoClicar: temHistorico ? () => navegar(-1) : undefined }}
        overlap
      >
        <div className="mt-3 flex items-center justify-between gap-3 desktop:mx-auto desktop:max-w-[760px]">
          <TopIconButton
            label="Mês anterior"
            icon={
              <span className="inline-flex rotate-180">
                <IconeSetaDireita />
              </span>
            }
            disabled={!g?.prevCycleKey}
            onClick={() => g?.prevCycleKey && irPara(g.prevCycleKey, localizacao.search)}
          />
          <span className="text-[12px] font-extrabold uppercase tracking-[1.2px] text-white/82">
            Gastos do mês
          </span>
          <TopIconButton
            label="Próximo mês"
            icon={<IconeSetaDireita />}
            disabled={!g?.nextCycleKey}
            onClick={() => g?.nextCycleKey && irPara(g.nextCycleKey, localizacao.search)}
          />
        </div>
      </GreenTop>
      <div className="relative z-10 mx-auto -mt-11 w-full max-w-[1120px] px-4 pb-8 tablet:px-6">
        {lancando && (
          <div className="pb-4">
            <NovaDespesa
              hoje={hoje}
              rendaInicial={rendaDoAtalho}
              aoSalvar={(chave) => {
                // Sem filtros, no mês da despesa: é onde ela aparece.
                setLancando(false);
                irPara(chave, "");
                setTentativa((n) => n + 1);
              }}
              aoCancelar={() => setLancando(false)}
            />
          </div>
        )}
        {corpo}
      </div>
    </section>
  );
}

function Seletor({
  rotulo,
  valor,
  aoMudar,
  children,
}: {
  rotulo: string;
  valor: string | null;
  aoMudar: (valor: string | null) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-[12px] font-bold text-ink-2">
      {rotulo}
      <select
        value={valor ?? ""}
        onChange={(evento) => aoMudar(evento.target.value || null)}
        className="h-11 rounded-xl border-[1.5px] border-chip-border bg-card px-3 text-[14px] font-bold text-ink"
      >
        <option value="">Todos</option>
        {children}
      </select>
    </label>
  );
}

function PainelDeFiltros({
  gastos,
  filtros,
  aoMudar,
  aoLimpar,
  acao,
}: {
  gastos: Resposta;
  filtros: Filtros;
  aoMudar: (chave: keyof Filtros, valor: string | null) => void;
  aoLimpar: () => void;
  acao: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3">
      <div>
        <p className="text-[12px] font-bold text-ink-2">Total · {textoDaQuantidade(gastos.count)}</p>
        <p className="text-[24px] font-extrabold text-ink">
          <Money cents={gastos.totalCents} />
        </p>
        <p className="text-[13px] text-ink-2">
          Nos ciclos de {gastos.year.year}: <Money cents={gastos.year.totalCents} className="font-bold" />
        </p>
      </div>
      <Seletor rotulo="Tipo de gasto" valor={filtros.tipo} aoMudar={(v) => aoMudar("tipo", v)}>
        {TIPOS.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </Seletor>
      <Seletor rotulo="Categoria" valor={filtros.categoria} aoMudar={(v) => aoMudar("categoria", v)}>
        {gastos.options.categories.map((c) => (
          <option key={c.id} value={c.id}>
            {rotuloDaCategoria(c)}
          </option>
        ))}
      </Seletor>
      <Seletor rotulo="Cartão ou conta" valor={filtros.cartao} aoMudar={(v) => aoMudar("cartao", v)}>
        {gastos.options.cards.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
        <option value={CARTAO_CONTA}>Conta (Pix, boleto, débito)</option>
      </Seletor>
      {temFiltro(filtros) && (
        <Button variant="secondary" onClick={aoLimpar}>
          Ver todos os gastos
        </Button>
      )}
      {acao}
    </Card>
  );
}

function Lista({ gastos }: { gastos: Resposta }) {
  if (gastos.items.length === 0) return <EmptyState title="Nenhum gasto com estes filtros neste mês." />;
  return (
    <Card className="flex flex-col gap-1">
      <h2 className="pb-1 text-[16px] font-extrabold text-ink">Do mais recente ao mais antigo</h2>
      {gastos.count > gastos.items.length && (
        <p className="text-[12px] text-ink-2">{textoDoCorte(gastos.items.length, gastos.count)}</p>
      )}
      <ul className="flex flex-col">
        {gastos.items.map((item) => (
          <li key={item.id} className="border-b border-divider text-ink last:border-b-0">
            <Link
              to={item.detailPath}
              className="flex min-h-11 items-center gap-3 py-2 text-inherit no-underline"
            >
              <SpendTypeDot type={item.spendType} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-bold">{item.name}</span>
                <span className="truncate text-[12px] text-ink-2">{detalheDoGasto(item)}</span>
              </span>
              <Money cents={-item.amountCents} className="shrink-0 text-[14px] font-extrabold" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
