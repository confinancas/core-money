import { useState } from "react";
import { MoneyInput } from "@/components/MoneyInput";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { isYmd } from "../../../shared/cycle";
import { formatMoneyInput, parseMoneyInput } from "../../../shared/money-input";
import { confirmManualReceipt } from "../../api/income";
import { ApiError, mensagemDoErro } from "../../lib/api";

type Props = {
  fixedIncomeId: string;
  // "confirmar": dia e valor. "tudo-em-dolar": só o dia, valor 0,00.
  modo: "confirmar" | "tudo-em-dolar";
  // Valor da renda em real, o padrão do campo (dólar: 0,00).
  valorPadraoCents: number;
  desde: string;
  hoje: string;
  aoConfirmar: () => void;
  aoJaConfirmada: () => void;
  aoCancelar: () => void;
};

const MENSAGEM_DO_DIA = "Escolha um dia deste ciclo ou do anterior.";
const MENSAGEM_DO_VALOR = "Informe quanto entrou.";

// Formulário no próprio cartão. A validação final é do servidor; aqui só o que dá para dizer sem ir lá.
export function ManualReceiptForm({
  fixedIncomeId,
  modo,
  valorPadraoCents,
  desde,
  hoje,
  aoConfirmar,
  aoJaConfirmada,
  aoCancelar,
}: Props) {
  const [dia, setDia] = useState(hoje);
  const [valor, setValor] = useState(formatMoneyInput(valorPadraoCents));
  const [erros, setErros] = useState<{ dia?: string; valor?: string; geral?: string }>({});
  const [salvando, setSalvando] = useState(false);

  async function confirmar() {
    const centavos = modo === "tudo-em-dolar" ? 0 : parseMoneyInput(valor);
    const novos: typeof erros = {};
    if (!isYmd(dia) || dia < desde || dia > hoje) novos.dia = MENSAGEM_DO_DIA;
    if (centavos === null) novos.valor = MENSAGEM_DO_VALOR;
    setErros(novos);
    if (novos.dia || centavos === null) return;
    setSalvando(true);
    try {
      await confirmManualReceipt(fixedIncomeId, { receivedOn: dia, amountCents: centavos });
      aoConfirmar();
    } catch (erro) {
      setSalvando(false);
      if (erro instanceof ApiError && erro.status === 409 && erro.code === "ja_confirmada") {
        aoJaConfirmada();
        return;
      }
      if (erro instanceof ApiError && erro.status === 422) {
        setErros({
          dia: erro.fields?.receivedOn,
          valor: erro.fields?.amountCents,
          geral:
            erro.fields?.receivedOn || (modo === "confirmar" && erro.fields?.amountCents)
              ? undefined
              : erro.message,
        });
        return;
      }
      setErros({ geral: mensagemDoErro(erro) });
    }
  }

  return (
    <form
      className="flex flex-col gap-3 border-t border-divider pt-4"
      onSubmit={(evento) => {
        evento.preventDefault();
        void confirmar();
      }}
    >
      <TextField
        label="Quando caiu"
        type="date"
        value={dia}
        min={desde}
        max={hoje}
        onChange={(evento) => setDia(evento.target.value)}
        error={erros.dia}
      />
      {modo === "confirmar" && (
        <MoneyInput
          label="Quanto entrou em reais"
          value={valor}
          onChange={setValor}
          error={erros.valor}
          hint={valorPadraoCents === 0 ? "Se ficou tudo em dólar, deixe 0,00." : undefined}
        />
      )}
      {erros.geral && (
        <p role="alert" className="text-[13px] text-danger">
          {erros.geral}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button type="submit" loading={salvando}>
          Confirmar
        </Button>
        <Button variant="secondary" onClick={aoCancelar} disabled={salvando}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
