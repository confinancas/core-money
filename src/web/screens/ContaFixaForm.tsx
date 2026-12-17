import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceTile } from "@/components/ui/choice-tile";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { GreenTop } from "@/components/ui/green-top";
import { SkeletonCard } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { cn } from "@/lib/utils";
import {
  type ContaFixa,
  type CorpoDaConta,
  FORMAS_DE_PAGAMENTO,
  VALOR_MAXIMO_EM_CENTAVOS,
} from "../../shared/api/fixed-bills";
import type { CategoryDTO } from "../../shared/categories";
import { formatMoneyInput, parseMoneyInput } from "../../shared/money-input";
import { SAVINGS_GROUP_LABEL, SPEND_TYPE_DEFS, type SpendType } from "../../shared/spend-types";
import { fetchCategories } from "../api/categories";
import { archiveFixedBill, createFixedBill, fetchFixedBill, updateFixedBill } from "../api/fixed-bills";
import { IconeSetaDireita } from "../components/icons";
import { MoneyInput } from "../components/MoneyInput";
import { ApiError } from "../lib/api";

// Nova conta fixa e Editar conta fixa (TASK-0406). O cadastro à mão é raro: a conta costuma nascer de marcar um
// pagamento. O rascunho fica no sessionStorage enquanto a pessoa escolhe a categoria, e sai ao salvar ou fechar.

const CHAVE_DO_RASCUNHO = "mm.contaFixa.rascunho";
const ERRO_DE_REDE = "Não deu para salvar. Tente de novo.";
const DIA_PADRAO = 10;

type Forma = (typeof FORMAS_DE_PAGAMENTO)[number];
type Campo = "name" | "amountCents";

const ROTULO_DA_FORMA: Record<Forma, string> = {
  boleto: "Boleto",
  pix: "Pix",
  debito: "Débito automático",
  cartao: "Cartão",
};
const AJUDA_DA_FORMA: Record<Forma, string> = {
  boleto: "O boleto aparece no DDA do banco e você paga pelo app do banco.",
  pix: "Você paga por Pix no vencimento.",
  debito: "O banco debita sozinho no vencimento, como a parcela do apartamento.",
  cartao: "A compra entra na fatura do cartão.",
};

type Rascunho = {
  fixedBillId: string | null;
  name: string;
  valor: string;
  dueDay: number;
  forma: Forma;
  categoryId: string | null;
  spendType: SpendType;
  remind: boolean;
};

function lerRascunho(): Rascunho | null {
  try {
    const bruto = sessionStorage.getItem(CHAVE_DO_RASCUNHO);
    return bruto === null ? null : (JSON.parse(bruto) as Rascunho);
  } catch {
    return null;
  }
}
function guardarRascunho(rascunho: Rascunho): void {
  try {
    sessionStorage.setItem(CHAVE_DO_RASCUNHO, JSON.stringify(rascunho));
  } catch {
    // sem armazenamento: a escolha da categoria perde o que foi digitado, nada além disso.
  }
}
function apagarRascunho(): void {
  try {
    sessionStorage.removeItem(CHAVE_DO_RASCUNHO);
  } catch {
    // nada a apagar
  }
}

export function ContaFixaForm() {
  const { fixedBillId = null } = useParams();
  const navegar = useNavigate();
  const localizacao = useLocation();
  const confirmar = useConfirm();
  const edicao = fixedBillId !== null;
  const escolhida = (localizacao.state as { categoriaEscolhida?: unknown } | null)?.categoriaEscolhida;

  const [carga, setCarga] = useState<"carregando" | "pronta" | "falhou" | "nao_existe">(
    edicao ? "carregando" : "pronta",
  );
  const [conta, setConta] = useState<ContaFixa | null>(null);
  const [categorias, setCategorias] = useState<CategoryDTO[]>([]);
  const [name, setName] = useState("");
  const [valor, setValor] = useState("");
  const [dueDay, setDueDay] = useState(DIA_PADRAO);
  const [forma, setForma] = useState<Forma>("boleto");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [spendType, setSpendType] = useState<SpendType>("fixos");
  const [remind, setRemind] = useState(true);
  const [erros, setErros] = useState<Partial<Record<Campo, string>>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    void fetchCategories().then(setCategorias, () => undefined);
  }, []);

  // Carrega a conta (edição) e, se há rascunho desta conta, o rascunho vale: a pessoa voltou do seletor de categoria.
  useEffect(() => {
    void tentativa;
    let ativa = true;
    const rascunho = lerRascunho();
    const doRascunho = rascunho !== null && rascunho.fixedBillId === fixedBillId;
    function aplicaRascunho(r: Rascunho) {
      setName(r.name);
      setValor(r.valor);
      setDueDay(r.dueDay);
      setForma(r.forma);
      setCategoryId(r.categoryId);
      setSpendType(r.spendType);
      setRemind(r.remind);
    }
    if (!edicao) {
      if (doRascunho) aplicaRascunho(rascunho);
      return;
    }
    setCarga("carregando");
    fetchFixedBill(fixedBillId).then(
      (lida) => {
        if (!ativa) return;
        setConta(lida);
        if (doRascunho) aplicaRascunho(rascunho);
        else {
          setName(lida.name);
          setValor(formatMoneyInput(lida.amountCents));
          setDueDay(lida.dueDay ?? DIA_PADRAO);
          setForma(lida.paymentMethod);
          setCategoryId(lida.category?.id ?? null);
          setSpendType(lida.spendType ?? "fixos");
          setRemind(lida.remind3Days);
        }
        setCarga("pronta");
      },
      (erro: unknown) => {
        if (ativa) setCarga(erro instanceof ApiError && erro.status === 404 ? "nao_existe" : "falhou");
      },
    );
    return () => {
      ativa = false;
    };
  }, [edicao, fixedBillId, tentativa]);

  // Voltando do seletor com uma categoria: o tipo passa a ser o padrão dela, se houver.
  useEffect(() => {
    // Refaz depois de a conta carregar: o rascunho dela não pode apagar a categoria que acabou de ser escolhida.
    void carga;
    if (typeof escolhida !== "string") return;
    setCategoryId(escolhida);
    const padrao = categorias.find((c) => c.id === escolhida)?.defaultSpendType;
    if (padrao) setSpendType(padrao);
  }, [escolhida, categorias, carga]);

  const noCartao = forma === "cartao";
  const categoria = categorias.find((c) => c.id === categoryId) ?? null;
  const tipoAtual = SPEND_TYPE_DEFS.find((t) => t.id === spendType);

  function escolherForma(proxima: Forma) {
    setForma(proxima);
    if (proxima === "cartao") {
      setRemind(false);
      if (spendType === "metas" || spendType === "investimentos") setSpendType("fixos");
    }
  }

  function irParaCategorias() {
    guardarRascunho({ fixedBillId, name, valor, dueDay, forma, categoryId, spendType, remind });
    const voltar = `${localizacao.pathname}${localizacao.search}`;
    const busca = new URLSearchParams({ ...(categoryId ? { selecionada: categoryId } : {}), voltar });
    navegar(`/categorias/escolher?${busca.toString()}`);
  }

  function fechar() {
    apagarRascunho();
    navegar("/contas");
  }

  async function salvar() {
    if (salvando) return;
    const centavos = parseMoneyInput(valor);
    const novosErros: Partial<Record<Campo, string>> = {};
    if (name.trim() === "") novosErros.name = "Dê um nome para a conta.";
    if (centavos === null || centavos < 1 || centavos > VALOR_MAXIMO_EM_CENTAVOS)
      novosErros.amountCents = "Informe o valor.";
    setErros(novosErros);
    setErroGeral(null);
    if (Object.keys(novosErros).length > 0 || centavos === null) return;
    const corpo: CorpoDaConta = {
      name: name.trim(),
      amountCents: centavos,
      dueDay: noCartao ? null : dueDay,
      paymentMethod: forma,
      categoryId,
      spendType,
      remind3Days: noCartao ? false : remind,
    };
    setSalvando(true);
    try {
      if (conta === null) await createFixedBill(corpo);
      else await updateFixedBill(conta.id, corpo);
      apagarRascunho();
      navegar("/contas");
    } catch (erro) {
      if (erro instanceof ApiError && erro.status === 422 && erro.code === "invalid_name")
        setErros({ name: erro.message });
      else if (erro instanceof ApiError && erro.status === 422 && erro.code === "invalid_amountCents")
        setErros({ amountCents: erro.message });
      else setErroGeral(ERRO_DE_REDE);
    } finally {
      setSalvando(false);
    }
  }

  async function arquivar() {
    if (conta === null) return;
    const confirmado = await confirmar({
      title: `Arquivar ${conta.name}?`,
      description: "Ela sai das próximas Contas do mês; o histórico continua.",
      confirmLabel: "Arquivar",
      tone: "danger",
    });
    if (!confirmado) return;
    try {
      await archiveFixedBill(conta.id);
      apagarRascunho();
      navegar("/contas");
    } catch (erro) {
      if (erro instanceof ApiError && erro.status === 404) navegar("/contas");
      else setErroGeral(ERRO_DE_REDE);
    }
  }

  const chipDoTipo = (tipo: (typeof SPEND_TYPE_DEFS)[number]) => (
    <ChoiceTile
      key={tipo.id}
      label={tipo.label}
      dotColor={tipo.color}
      selected={tipo.id === spendType}
      onSelect={() => setSpendType(tipo.id)}
    />
  );
  const doLimite = SPEND_TYPE_DEFS.filter((t) => !t.savings);
  const guardados = SPEND_TYPE_DEFS.filter((t) => t.savings);

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="form"
        title={edicao ? "Editar conta fixa" : "Nova conta fixa"}
        close={{ to: "/contas", label: "Fechar", aoClicar: fechar }}
        overlap
      />
      <div className="mx-auto -mt-11 w-full max-w-[1120px] px-4 pb-8 tablet:px-6">
        {carga === "carregando" && <SkeletonCard />}
        {carga === "falhou" && (
          <ErrorState title="Não deu para abrir esta conta." onRetry={() => setTentativa((n) => n + 1)} />
        )}
        {carga === "nao_existe" && <EmptyState title="Esta conta não existe mais." />}
        {carga === "pronta" && (
          <form
            noValidate
            onSubmit={(evento) => {
              evento.preventDefault();
              void salvar();
            }}
            className="flex flex-col gap-5"
          >
            <div className="grid grid-cols-1 items-start gap-5 tablet:grid-cols-2">
              <Card className="flex flex-col gap-5">
                {!edicao && (
                  <p
                    role="note"
                    className="rounded-field bg-warn-bg px-3 py-2.5 text-[13px] leading-[1.5] text-ink"
                  >
                    Fatura de cartão não é conta fixa. Os cartões conectados ao app já entram sozinhos. A
                    fatura de um cartão de banco não conectado também não é conta fixa: muda todo mês, então é
                    gasto variável.
                  </p>
                )}
                <TextField
                  label="Nome"
                  placeholder="Ex.: Parcela do apartamento, Energia, Condomínio"
                  value={name}
                  onChange={(evento) => setName(evento.target.value)}
                  error={erros.name}
                />
                <MoneyInput
                  label="Valor estimado"
                  value={valor}
                  onChange={setValor}
                  onBlur={() => {
                    const centavos = parseMoneyInput(valor);
                    if (centavos !== null) setValor(formatMoneyInput(centavos));
                  }}
                  hint="Usado até o primeiro pagamento. Depois, a previsão usa o que foi pago no mês anterior."
                  error={erros.amountCents}
                />
                {!noCartao && (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[13px] text-ink-2">Vencimento</span>
                      <span className="text-[15px] font-bold text-ink">Todo dia {dueDay}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Diminuir dia"
                        onClick={() => setDueDay((atual) => (atual <= 1 ? 31 : atual - 1))}
                        className="flex size-11 items-center justify-center rounded-full border-[1.5px] border-chip-border bg-card text-[18px] font-extrabold text-primary-ink"
                      >
                        −
                      </button>
                      <span className="w-9 text-center text-[16px] font-extrabold text-ink tabular-nums">
                        {dueDay}
                      </span>
                      <button
                        type="button"
                        aria-label="Aumentar dia"
                        onClick={() => setDueDay((atual) => (atual >= 31 ? 1 : atual + 1))}
                        className="flex size-11 items-center justify-center rounded-full border-[1.5px] border-chip-border bg-card text-[18px] font-extrabold text-primary-ink"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}
                <fieldset className="flex flex-col gap-3">
                  <legend className="text-[13px] text-ink-2">Como você paga</legend>
                  <div role="radiogroup" aria-label="Como você paga" className="grid grid-cols-2 gap-2">
                    {FORMAS_DE_PAGAMENTO.map((opcao) => (
                      <ChoiceTile
                        key={opcao}
                        label={ROTULO_DA_FORMA[opcao]}
                        selected={opcao === forma}
                        onSelect={() => escolherForma(opcao)}
                      />
                    ))}
                  </div>
                  <p className="text-[12px] leading-[1.5] text-ink-2">{AJUDA_DA_FORMA[forma]}</p>
                </fieldset>
                <p className="text-[12px] leading-[1.5] text-ink-2">
                  {conta?.matchLabel ? (
                    `Reconhece os pagamentos de ${conta.matchLabel}.`
                  ) : (
                    <>
                      Para o app reconhecer os pagamentos, abra o primeiro em{" "}
                      {edicao ? (
                        <Link to="/contas/pagamentos" className="font-bold text-primary underline">
                          "Ver pagamentos do ciclo"
                        </Link>
                      ) : (
                        '"Ver pagamentos do ciclo"'
                      )}{" "}
                      e ligue "É conta fixa", escolhendo esta conta.
                    </>
                  )}
                </p>
              </Card>

              <div className="flex flex-col gap-5">
                <Card className="flex flex-col gap-4">
                  <button
                    type="button"
                    onClick={irParaCategorias}
                    className="flex min-h-[52px] items-center justify-between gap-3 text-left"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[12px] font-semibold text-ink-3">Categoria</span>
                      <span className="break-words text-[17px] font-extrabold text-ink">
                        {categoria?.name ?? "Escolher"}
                      </span>
                    </span>
                    <IconeSetaDireita size={20} className="shrink-0 text-primary" />
                  </button>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[12px] text-ink-3">Tipo de gasto</p>
                    <p className="text-right text-[13px] font-extrabold text-ink">{tipoAtual?.label ?? ""}</p>
                  </div>
                  <div role="radiogroup" aria-label="Tipo de gasto" className="flex flex-col gap-3">
                    <div className={cn("grid gap-2", noCartao ? "grid-cols-3" : "grid-cols-2")}>
                      {doLimite.map(chipDoTipo)}
                    </div>
                    {!noCartao && (
                      <div className="flex flex-col gap-2 rounded-[14px] border border-dashed border-primary bg-primary-soft/40 p-3">
                        <p className="text-[11px] font-bold uppercase tracking-[1px] text-primary-ink">
                          {SAVINGS_GROUP_LABEL}
                        </p>
                        <div className="grid grid-cols-2 gap-2">{guardados.map(chipDoTipo)}</div>
                      </div>
                    )}
                  </div>
                  <p className="text-[12px] leading-[1.45] text-ink-2">
                    Ex.: aluguel e energia em Custos fixos; streaming ou aluguel do carro em Conforto;
                    faculdade em Educação.
                  </p>
                </Card>

                {!noCartao && (
                  <Card className="flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-[15px] font-extrabold text-ink">Avisar 3 dias antes</h2>
                      <p className="mt-1 text-[12px] leading-[1.5] text-ink-2">
                        Notificação se ainda não estiver paga.
                      </p>
                    </div>
                    <Switch checked={remind} onCheckedChange={setRemind} label="Avisar 3 dias antes" />
                  </Card>
                )}

                <div className="rounded-card border border-primary-soft-2 bg-primary-soft px-[22px] py-4 text-[13px] leading-[1.5] text-ink">
                  {noCartao
                    ? "Entra em Contas do mês, mas não soma no quanto depositar: já está na fatura."
                    : "Entra em Contas do mês todo ciclo e soma no quanto depositar até ser paga."}
                </div>
              </div>
            </div>

            {erroGeral !== null && (
              <p role="alert" className="text-[13px] text-danger">
                {erroGeral}
              </p>
            )}
            <div className="sticky bottom-0 z-10 flex flex-col gap-3 bg-bg py-3 desktop:flex-row desktop:justify-end">
              {edicao && (
                <Button variant="secondary" onClick={() => void arquivar()}>
                  Arquivar conta fixa
                </Button>
              )}
              <Button type="submit" loading={salvando}>
                {edicao ? "Salvar alterações" : "Salvar conta fixa"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
