import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { addMonthsClamped } from "../../../shared/cycle";
import { LIMIT_BASIS_SHORT } from "../../../shared/fixed-incomes";
import type { RendaDoCiclo } from "../../../shared/income";
import { undoManualReceipt } from "../../api/income";
import { mensagemDoErro } from "../../lib/api";
import {
  caminhoDoPix,
  mostraFicouEmDolar,
  mostraPartes,
  type ParteDaRenda,
  parteDaRenda,
  passouDoQueFicou,
  podeConfirmar,
  podeFicarTudoEmDolar,
  reciboDesfazivel,
  subtituloDoCartao,
} from "./format";
import { ManualReceiptForm } from "./ManualReceiptForm";

type Props = {
  renda: RendaDoCiclo;
  // Ciclo que já fechou: lançar à mão só vale no ciclo de hoje.
  cicloFechado: boolean;
  // Início do ciclo mostrado: o recebimento vale neste ciclo ou no anterior.
  inicioDoCiclo: string;
  hoje: string;
  aoMudar: () => void;
  aoJaConfirmada: () => void;
};

const LINHA = "flex items-center justify-between gap-3 border-t border-divider py-3.5";

function Parte({
  parte,
  aoDesfazer,
  desfazendo,
}: {
  parte: ParteDaRenda;
  aoDesfazer: () => void;
  desfazendo: boolean;
}) {
  const texto = (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[15px] font-semibold text-ink">{parte.title}</span>
      <span className="text-[12px] text-ink-2">
        {parte.line}
        {parte.extraCents > 0 && (
          <>
            {" "}
            · <Money cents={parte.extraCents} /> é extra
          </>
        )}
      </span>
    </span>
  );
  return (
    <li className={LINHA}>
      {parte.transactionId ? (
        <Link to={caminhoDoPix(parte.transactionId)} className="min-w-0 text-inherit no-underline">
          {texto}
        </Link>
      ) : (
        texto
      )}
      <span className="flex shrink-0 items-center gap-3">
        <Money cents={parte.amountCents} className="whitespace-nowrap text-[15px] font-bold" />
        {parte.manual && (
          <Button
            variant="secondary"
            className="h-9 px-3 text-[13px]"
            onClick={aoDesfazer}
            loading={desfazendo}
          >
            Desfazer
          </Button>
        )}
      </span>
    </li>
  );
}

// Um cartão por renda fixa: o que veio do servidor (previsto, trazido, cotação, partes) e os atalhos manuais.
export function FixedIncomeCard({
  renda,
  cicloFechado,
  inicioDoCiclo,
  hoje,
  aoMudar,
  aoJaConfirmada,
}: Props) {
  const [formulario, setFormulario] = useState<"confirmar" | "tudo-em-dolar" | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const dolar = renda.currency === "USD";

  async function desfazer(receiptId: string) {
    setDesfazendo(true);
    setErro(null);
    try {
      await undoManualReceipt(renda.id, receiptId);
      aoMudar();
    } catch (falha) {
      setErro(mensagemDoErro(falha));
    } finally {
      setDesfazendo(false);
    }
  }

  const desfazivel = reciboDesfazivel(renda);
  const valor = dolar ? (
    renda.expectedBrlCents !== null ? (
      <Money cents={renda.expectedBrlCents} className="text-[18px] font-extrabold" />
    ) : (
      <span className="text-[18px] font-extrabold">
        US$ <Money cents={renda.amountCents} />
      </span>
    )
  ) : renda.received ? (
    <Money cents={renda.broughtCents} className="text-[18px] font-extrabold" />
  ) : (
    <span className="flex flex-col items-end text-ink-2">
      <Money cents={renda.amountCents} className="text-[18px] font-extrabold" />
      <span className="text-[11px] font-bold">previsto</span>
    </span>
  );

  return (
    <Card className="flex flex-col pb-3">
      <div className="flex items-start justify-between gap-3 pb-2.5">
        <div className="flex min-w-0 flex-col gap-[3px]">
          <h2 className="text-[18px] font-extrabold text-ink">{renda.name}</h2>
          {dolar && (
            <span className="text-[12px] text-ink-2">
              Renda fixa · US$ <Money cents={renda.amountCents} />
            </span>
          )}
          <span className="text-[12px] text-ink-2">{subtituloDoCartao(renda)}</span>
        </div>
        <div className="shrink-0 whitespace-nowrap">{valor}</div>
      </div>

      {desfazivel && (
        <div className="pb-2">
          <Button
            variant="secondary"
            className="h-9 px-3 text-[13px]"
            onClick={() => void desfazer(desfazivel.id)}
            loading={desfazendo}
          >
            Desfazer
          </Button>
        </div>
      )}

      {mostraPartes(renda) && renda.receipts.length > 0 && (
        <ul>
          {renda.receipts.map((recibo) => (
            <Parte
              key={recibo.id}
              parte={parteDaRenda(recibo, renda)}
              aoDesfazer={() => void desfazer(recibo.id)}
              desfazendo={desfazendo}
            />
          ))}
        </ul>
      )}

      {dolar && renda.paidCents > 0 && (
        <div className={LINHA}>
          <span className="flex flex-col gap-0.5">
            <span className="text-[15px] font-semibold text-ink">Despesas pagas direto dele</span>
            <span className="text-[12px] text-ink-2">
              {passouDoQueFicou(renda)
                ? "Passaram do que ficou em dólar neste ciclo"
                : "Lançadas à mão, fora do limite do mês"}
            </span>
          </span>
          <Money cents={renda.paidCents} className="text-[15px] font-bold text-ink-2" />
        </div>
      )}

      {mostraFicouEmDolar(renda) && (
        <div className={LINHA}>
          <span className="flex flex-col gap-0.5">
            <span className="text-[15px] font-semibold text-ink">Ficou em dólar</span>
            <span className="flex items-center gap-2 text-[12px] text-ink-2">
              {renda.paidCents > 0 ? "Previsto − trazido − despesas" : "Previsto − trazido"}
              <span className="rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-extrabold text-success-ink">
                Investimento
              </span>
            </span>
          </span>
          <Money cents={renda.keptCents} className="text-[15px] font-bold text-ink-2" />
        </div>
      )}

      {dolar && (
        <div className="border-t border-divider py-3">
          <Link
            to={`/gastos/atual?lancar=${encodeURIComponent(renda.id)}`}
            className="flex min-h-11 items-center text-[14px] font-bold text-primary no-underline"
          >
            Lançar imposto ou despesa paga direto dele
          </Link>
        </div>
      )}

      {renda.limit && renda.limit.average12Cents > 0 && (
        <dl className="flex flex-col gap-1.5 border-t border-divider py-3.5 text-[13px] text-ink-2">
          <div className="flex items-baseline justify-between gap-3">
            <dt>No limite deste ciclo · {LIMIT_BASIS_SHORT[renda.limit.basis]}</dt>
            <dd className="font-bold text-ink">
              <Money cents={renda.limit.baseCents} />
            </dd>
          </div>
          {renda.limit.basis !== "media12" && (
            <div className="flex items-baseline justify-between gap-3">
              <dt>Média de 12 meses, sem extras</dt>
              <dd className="font-bold">
                <Money cents={renda.limit.average12Cents} />
              </dd>
            </div>
          )}
        </dl>
      )}
      {renda.limit?.aboveUsual && (
        <p className="mb-2 rounded-field bg-warn-bg px-4 py-3 text-[13px] leading-normal text-warn">
          Veio bem acima do normal. Se tem 13º ou PLR aqui, toque no depósito e diga quanto é extra.
        </p>
      )}

      {erro && (
        <p role="alert" className="pt-2 text-[13px] text-danger">
          {erro}
        </p>
      )}

      {formulario === null && !cicloFechado && podeConfirmar(renda) && (
        <div className="pt-2">
          <Button variant="secondary" full onClick={() => setFormulario("confirmar")}>
            Confirmar que caiu
          </Button>
        </div>
      )}
      {formulario === null && !cicloFechado && podeFicarTudoEmDolar(renda) && (
        <div className="flex flex-col gap-2 pt-2">
          <Button variant="secondary" full onClick={() => setFormulario("tudo-em-dolar")}>
            Ficou tudo em dólar
          </Button>
          <p className="text-[12px] leading-[1.45] text-ink-2">
            Use quando nada foi trazido para o Brasil neste ciclo. O valor entra como Investimento.
          </p>
        </div>
      )}
      {formulario !== null && (
        <ManualReceiptForm
          fixedIncomeId={renda.id}
          modo={formulario}
          valorPadraoCents={dolar ? 0 : renda.amountCents}
          desde={addMonthsClamped(inicioDoCiclo, -1)}
          hoje={hoje}
          aoConfirmar={() => {
            setFormulario(null);
            aoMudar();
          }}
          aoJaConfirmada={() => {
            setFormulario(null);
            aoJaConfirmada();
          }}
          aoCancelar={() => setFormulario(null)}
        />
      )}
    </Card>
  );
}
