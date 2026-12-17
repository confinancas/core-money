import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import type { CorpoDoPatch, DetalheDaCompra } from "../../shared/api/transactions";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import type { SpendType } from "../../shared/spend-types";
import {
  criarRegraDoNome,
  fetchMatchLabel,
  fetchTransaction,
  marcarPagamentoDeCartao,
  patchTransaction,
} from "../api/transactions";
import { type Aba, destinoDeVoltar } from "../app/frame/aba";
import { useRotaAtual } from "../app/rota-atual";
import { EmptyState } from "../components/ui/empty-state";
import { ErrorState } from "../components/ui/error-state";
import { GreenTop } from "../components/ui/green-top";
import { SkeletonCard } from "../components/ui/skeleton";
import { useQueueNavigation } from "../hooks/useQueueNavigation";
import { ApiError } from "../lib/api";
import { ApagarDespesa } from "./transaction/ApagarDespesa";
import { CardPaymentToggle } from "./transaction/CardPaymentToggle";
import { CategoryCard } from "./transaction/CategoryCard";
import { DetailRows } from "./transaction/DetailRows";
import { FixedBillToggle } from "./transaction/FixedBillToggle";
import { HideToggle } from "./transaction/HideToggle";
import { PaymentNotice } from "./transaction/PaymentNotice";
import { QueueFooter } from "./transaction/QueueFooter";
import { SpendTypePicker } from "./transaction/SpendTypePicker";
import { type ResultadoDoNome, TitleCard } from "./transaction/TitleCard";
import {
  podeOcultar,
  podeSerContaFixa,
  rotuloDoPagamento,
  temTipoDeGasto,
  tituloDaCompra,
} from "./transaction/view-model";

// Compra (TASK-0403): o detalhe de uma compra do cartão, ou de uma saída da conta (débito, boleto, outra). Nome próprio,
// categoria, tipo e ocultar. Cada mudança grava na hora, com atualização otimista; se o servidor recusa ou cai, o
// controle volta ao anterior e o aviso aparece sob o cartão afetado. Celular: uma coluna; tablet: título e categoria à
// esquerda, linhas e ocultar à direita; desktop: três colunas (título | categoria e tipo | linhas e ocultar).

type CampoComErro = "nome" | "tipo" | "ocultar" | "cartao";
type Estado = "carregando" | "pronta" | "falhou" | "nao_existe";

export function Compra() {
  const { transactionId = "" } = useParams();
  const navegar = useNavigate();
  const localizacao = useLocation();
  const { aba } = useRotaAtual();
  const [dados, setDados] = useState<DetalheDaCompra | null>(null);
  const [estado, setEstado] = useState<Estado>("carregando");
  const [erros, setErros] = useState<Partial<Record<CampoComErro, string>>>({});
  const [matchLabel, setMatchLabel] = useState<string | null>(null);
  const partida = useRef(0);
  const [busca] = useSearchParams();
  // Modo fila (TASK-0404): ?fila=1 mostra "N de M" e o rodapé que leva ao próximo item. A compra já grava na hora.
  const emFila = busca.get("fila") === "1";
  const fila = useQueueNavigation(transactionId, emFila, dados?.localDate ?? null);

  // Cada carga tem um número: só a última ainda vale. Ao voltar de Escolher categoria, a tela monta de novo e relê.
  const carregar = useCallback(async () => {
    const esta = ++partida.current;
    setEstado((atual) => (atual === "pronta" ? atual : "carregando"));
    try {
      const lida = await fetchTransaction(transactionId);
      if (esta !== partida.current) return;
      setDados(lida);
      // O rótulo do destinatário vem da categorização (TASK-0302); se falhar, o texto usa o nome da compra.
      void fetchMatchLabel(transactionId)
        .then((rotulo) => {
          if (esta === partida.current) setMatchLabel(rotulo);
        })
        .catch(() => undefined);
      setEstado("pronta");
    } catch (erro) {
      if (esta !== partida.current) return;
      setEstado(erro instanceof ApiError && erro.status === 404 ? "nao_existe" : "falhou");
    }
  }, [transactionId]);

  useEffect(() => {
    void carregar();
    return () => {
      partida.current++;
    };
  }, [carregar]);

  // Grava um campo: mostra o valor novo já (só as chaves que a ação muda); se o PATCH falha, volta só essas chaves ao
  // valor anterior. Outro campo gravado enquanto isso fica como está (F4). O nome tem aviso próprio no cartão.
  async function gravar(
    campo: CampoComErro,
    corpo: CorpoDoPatch,
    mudanca: Partial<DetalheDaCompra>,
  ): Promise<boolean> {
    const anterior = dados;
    if (anterior === null) return false;
    setErros({});
    setDados({ ...anterior, ...mudanca });
    try {
      setDados(await patchTransaction(transactionId, corpo));
      return true;
    } catch {
      const chaves = Object.keys(mudanca) as (keyof DetalheDaCompra)[];
      setDados((atual) =>
        atual === null
          ? atual
          : { ...atual, ...Object.fromEntries(chaves.map((chave) => [chave, anterior[chave]])) },
      );
      if (campo !== "nome") setErros({ [campo]: "Não deu para salvar. Tente de novo." });
      return false;
    }
  }

  // "É pagamento de cartão" em débito, boleto ou outra saída (TASK-0404): liga ou desliga, e relê o detalhe.
  async function alternarPagamento(ligada: boolean) {
    try {
      await marcarPagamentoDeCartao(transactionId, ligada);
      await carregar();
      // O item entrou ou saiu da fila: o subtítulo e o "faltam" se refazem.
      await fila.recarregar();
    } catch {
      setErros({ cartao: "Não deu para salvar. Tente de novo." });
    }
  }

  async function irParaProximo() {
    if (dados === null) return;
    navegar(await fila.proximoCaminho(dados.localDate));
  }

  function escolherTipo(tipo: SpendType) {
    if (dados === null || dados.spendType === tipo) return;
    void gravar("tipo", { spendType: tipo }, { spendType: tipo, spendTypeSource: "escolhido" });
  }

  function alternarOcultar(oculta: boolean) {
    if (dados === null) return;
    void gravar(
      "ocultar",
      { hidden: oculta },
      { hidden: oculta, hiddenReason: oculta ? "gasto_terceiros" : null },
    );
  }

  // Nome: PATCH com o nome (null volta ao original). Com a chave ligada, depois a regra só com o nome; se só a regra
  // falha, o nome fica salvo e a edição continua aberta.
  async function salvarNome(nome: string | null, comRegra: boolean): Promise<ResultadoDoNome> {
    const original = dados?.originalDescription ?? "";
    const gravado = await gravar(
      "nome",
      { customName: nome },
      { customName: nome, displayName: nome ?? original },
    );
    if (!gravado) return "erro";
    if (!comRegra || nome === null) return "ok";
    try {
      await criarRegraDoNome(transactionId, nome);
      return "ok";
    } catch {
      return "erro_da_regra";
    }
  }

  const voltarPara = destinoDeVoltar(aba);
  // Se a compra veio de outra tela (há histórico), a seta volta a ela; sem histórico (aberta direto), vai para a aba. A
  // marca temHistorico vem no estado da própria entrada: a volta do seletor a repassa, porque ele troca esta entrada.
  const marcaDeHistorico = (localizacao.state as { temHistorico?: unknown } | null)?.temHistorico;
  const temHistorico =
    typeof marcaDeHistorico === "boolean" ? marcaDeHistorico : localizacao.key !== "default";
  function voltar() {
    if (emFila) navegar(fila.caminhoDeVolta);
    else if (temHistorico) navegar(-1);
    else navegar(voltarPara);
  }

  const hoje = todayInSaoPaulo(new Date());
  // O título segue a base do movimento: um boleto marcado como pagamento de cartão continua "Boleto".
  const titulo = dados === null ? "Compra" : tituloDaCompra(dados.baseMovement);

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="detail"
        title={titulo}
        back={{ to: emFila ? fila.caminhoDeVolta : voltarPara, label: "Voltar", aoClicar: voltar }}
        subtitle={
          emFila && fila.estado !== null && fila.estado.position !== null
            ? `${fila.estado.position} de ${fila.estado.total} para categorizar`
            : undefined
        }
        overlap
      />

      {estado === "carregando" && (
        <div className="mx-auto -mt-11 w-full max-w-[1120px] px-4 tablet:px-6">
          <SkeletonCard />
        </div>
      )}
      {estado === "falhou" && (
        <div className="mx-auto -mt-11 w-full max-w-[1120px] px-4 tablet:px-6">
          <ErrorState title="Não deu para abrir esta compra." onRetry={() => void carregar()} />
        </div>
      )}
      {estado === "nao_existe" && (
        <div className="mx-auto -mt-11 w-full max-w-[1120px] px-4 tablet:px-6">
          <EmptyState title="Esta compra não existe mais." />
        </div>
      )}
      {estado === "pronta" && dados !== null && (
        <Corpo
          dados={dados}
          aba={aba}
          temHistorico={temHistorico}
          hoje={hoje}
          erros={erros}
          aoEscolherTipo={escolherTipo}
          aoAlternarOcultar={alternarOcultar}
          aoSalvarNome={salvarNome}
          matchLabel={matchLabel}
          aoAlternarPagamento={alternarPagamento}
          aoApagar={voltar}
          aoMudarContaFixa={(conta) =>
            setDados((atual) => (atual === null ? atual : { ...atual, fixedBill: conta }))
          }
          fila={emFila ? fila.estado : null}
          aoProximo={() => void irParaProximo()}
        />
      )}
    </section>
  );
}

function Corpo({
  dados,
  aba,
  temHistorico,
  hoje,
  erros,
  aoEscolherTipo,
  aoAlternarOcultar,
  aoSalvarNome,
  aoAlternarPagamento,
  aoApagar,
  aoMudarContaFixa,
  fila,
  aoProximo,
  matchLabel,
}: {
  dados: DetalheDaCompra;
  aba: Aba | null;
  temHistorico: boolean;
  hoje: string;
  erros: Partial<Record<CampoComErro, string>>;
  aoEscolherTipo: (tipo: SpendType) => void;
  aoAlternarOcultar: (oculta: boolean) => void;
  aoSalvarNome: (nome: string | null, comRegra: boolean) => Promise<ResultadoDoNome>;
  aoAlternarPagamento: (ligada: boolean) => void;
  aoApagar: () => void;
  aoMudarContaFixa: (conta: { id: string; name: string } | null) => void;
  matchLabel: string | null;
  fila: { faltam: number; position: number | null; total: number } | null;
  aoProximo: () => void;
}) {
  return (
    <div className="mx-auto -mt-11 grid grid-cols-1 w-full max-w-[1120px] items-start gap-5 px-4 pb-8 tablet:grid-cols-2 tablet:px-6 desktop:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-5 tablet:col-start-1 tablet:row-start-1 desktop:col-start-1 desktop:row-start-1">
        <TitleCard detalhe={dados} hoje={hoje} aoSalvarNome={aoSalvarNome} />
      </div>

      <div className="flex min-w-0 flex-col gap-5 tablet:col-start-1 tablet:row-start-2 desktop:col-start-2 desktop:row-start-1">
        {dados.isCardPayment ? (
          <PaymentNotice />
        ) : (
          <CategoryCard detalhe={dados} aba={aba} temHistorico={temHistorico} />
        )}
        {temTipoDeGasto(dados) && (
          <SpendTypePicker detalhe={dados} erro={erros.tipo ?? null} aoEscolher={aoEscolherTipo} />
        )}
        {podeSerContaFixa(dados) && (
          <FixedBillToggle
            transacaoId={dados.id}
            fixedBill={dados.fixedBill}
            noCartao={dados.card !== null}
            aoMudar={aoMudarContaFixa}
          />
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-5 tablet:col-start-2 tablet:row-span-2 tablet:row-start-1 desktop:col-start-3 desktop:row-span-1 desktop:row-start-1">
        <DetailRows detalhe={dados} />
        {dados.canMarkCardPayment && (
          <CardPaymentToggle
            ligada={dados.isCardPayment}
            matchLabel={rotuloDoPagamento(matchLabel, dados.displayName)}
            preposicao="de"
            erro={erros.cartao ?? null}
            aoMudar={aoAlternarPagamento}
          />
        )}
        {dados.manual ? (
          <ApagarDespesa transacaoId={dados.id} aoApagar={aoApagar} />
        ) : (
          podeOcultar(dados) && (
            <HideToggle hidden={dados.hidden} erro={erros.ocultar ?? null} aoMudar={aoAlternarOcultar} />
          )
        )}
        {fila !== null && (
          <QueueFooter
            fila={{ faltam: fila.faltam, ultimo: fila.faltam === 0 }}
            salvando={false}
            aoClicar={aoProximo}
          />
        )}
      </div>
    </div>
  );
}
