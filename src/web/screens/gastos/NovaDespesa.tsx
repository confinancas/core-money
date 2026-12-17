import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { primeiroDiaDaDespesa } from "../../../shared/api/manual-expenses";
import type { CategoryDTO } from "../../../shared/categories";
import type { FixedIncomeDto } from "../../../shared/fixed-incomes";
import { parseMoneyInput } from "../../../shared/money-input";
import { fetchCategories } from "../../api/categories";
import { fetchFixedIncomes } from "../../api/fixed-incomes";
import { lancarDespesa } from "../../api/transactions";
import { MoneyInput } from "../../components/MoneyInput";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { ErrorState } from "../../components/ui/error-state";
import { SkeletonCard } from "../../components/ui/skeleton";
import { TextField } from "../../components/ui/text-field";
import { ApiError, mensagemDoErro } from "../../lib/api";
import { rotuloDaCategoria } from "./view-model";

type Props = {
  hoje: string;
  // A renda em dólar já escolhida, quando o casal veio do cartão dela na tela Renda.
  rendaInicial: string | null;
  aoSalvar: (cycleKey: string) => void;
  aoCancelar: () => void;
};

type Erros = Partial<
  Record<"description" | "amountCents" | "date" | "categoryId" | "fixedIncomeId", string>
> & {
  geral?: string;
};

// Lançar despesa (TASK-0223): o que o banco não conta, como um imposto pago por uma conta que não está ligada. A
// validação é a do servidor; aqui só o valor em texto vira centavos.
export function NovaDespesa({ hoje, rendaInicial, aoSalvar, aoCancelar }: Props) {
  const [listas, setListas] = useState<{ categorias: CategoryDTO[]; dolares: FixedIncomeDto[] } | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [descricao, setDescricao] = useState("");
  const [valor, setValor] = useState("");
  const [dia, setDia] = useState(hoje);
  const [categoria, setCategoria] = useState("");
  const [renda, setRenda] = useState(rendaInicial ?? "");
  const [erros, setErros] = useState<Erros>({});
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    void tentativa;
    let ativa = true;
    setFalhou(false);
    Promise.all([fetchCategories(), fetchFixedIncomes()])
      .then(([categorias, rendas]) => {
        if (ativa)
          setListas({ categorias, dolares: rendas.fixedIncomes.filter((r) => r.currency === "USD") });
      })
      .catch(() => {
        if (ativa) setFalhou(true);
      });
    return () => {
      ativa = false;
    };
  }, [tentativa]);

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    const centavos = parseMoneyInput(valor);
    if (centavos === null) {
      setErros({ amountCents: "Informe quanto foi." });
      return;
    }
    setSalvando(true);
    setErros({});
    try {
      const despesa = await lancarDespesa({
        description: descricao,
        amountCents: centavos,
        date: dia,
        categoryId: categoria,
        fixedIncomeId: renda || null,
      });
      aoSalvar(despesa.cycleKey);
    } catch (erro) {
      setSalvando(false);
      setErros(erro instanceof ApiError && erro.fields ? erro.fields : { geral: mensagemDoErro(erro) });
    }
  }

  if (falhou) {
    return <ErrorState title="Não deu para abrir o lançamento." onRetry={() => setTentativa((n) => n + 1)} />;
  }
  if (listas === null) return <SkeletonCard />;
  const nomes = new Map(listas.categorias.map((c) => [c.id, c.name]));

  return (
    <Card>
      <form className="flex flex-col gap-4" onSubmit={(evento) => void salvar(evento)} noValidate>
        <div className="flex flex-col gap-1">
          <h2 className="text-[16px] font-extrabold text-ink">Lançar despesa</h2>
          <p className="text-[12px] leading-[1.5] text-ink-2">
            Para o que não passa pelas contas ligadas, como um imposto ou algo pago em dinheiro.
          </p>
        </div>
        <TextField
          label="O que foi"
          value={descricao}
          onChange={(evento) => setDescricao(evento.target.value)}
          error={erros.description}
        />
        <MoneyInput
          label="Valor em reais"
          prefixo="R$"
          value={valor}
          onChange={setValor}
          error={erros.amountCents}
        />
        <TextField
          label="Dia do pagamento"
          type="date"
          value={dia}
          min={primeiroDiaDaDespesa(hoje)}
          max={hoje}
          onChange={(evento) => setDia(evento.target.value)}
          error={erros.date}
        />
        <Escolha
          rotulo="Categoria"
          valor={categoria}
          aoMudar={setCategoria}
          erro={erros.categoryId}
          dica="O tipo de gasto vem da categoria. Dá para trocar depois, tocando na despesa."
        >
          <option value="">Escolha</option>
          {listas.categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {rotuloDaCategoria({
                id: c.id,
                name: c.name,
                parentName: c.parentId === null ? null : (nomes.get(c.parentId) ?? null),
              })}
            </option>
          ))}
        </Escolha>
        {listas.dolares.length > 0 && (
          <Escolha
            rotulo="De onde saiu o dinheiro"
            valor={renda}
            aoMudar={setRenda}
            erro={erros.fixedIncomeId}
            dica={
              renda === ""
                ? "Conta no limite do mês."
                : "Sai do que ficou em dólar. Aparece nos gastos, mas não conta no limite do mês."
            }
          >
            <option value="">Do dia a dia (conta ou dinheiro)</option>
            {listas.dolares.map((r) => (
              <option key={r.id} value={r.id}>
                Direto do salário: {r.name}
              </option>
            ))}
          </Escolha>
        )}
        {erros.geral && (
          <p role="alert" className="text-[13px] text-danger">
            {erros.geral}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button type="submit" loading={salvando}>
            Salvar
          </Button>
          <Button variant="secondary" onClick={aoCancelar} disabled={salvando}>
            Cancelar
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Escolha({
  rotulo,
  valor,
  aoMudar,
  erro,
  dica,
  children,
}: {
  rotulo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  erro?: string;
  dica: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[13px] text-ink-2">
        {rotulo}
      </label>
      <select
        id={id}
        value={valor}
        onChange={(evento) => aoMudar(evento.target.value)}
        aria-invalid={erro ? true : undefined}
        aria-describedby={`${id}-texto`}
        className={`h-[52px] w-full min-w-0 rounded-field border bg-field px-4 text-[16px] text-ink ${erro ? "border-danger" : "border-field-border"}`}
      >
        {children}
      </select>
      <p id={`${id}-texto`} className={`text-[13px] ${erro ? "text-danger" : "text-ink-2"}`}>
        {erro ?? dica}
      </p>
    </div>
  );
}
