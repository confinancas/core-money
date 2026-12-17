import { Link } from "react-router";
import { Card } from "@/components/ui/card";
import { HiddenItem } from "@/components/ui/hidden-item";
import { Money } from "@/components/ui/money";
import type { EntradaDaRenda, EntradasDoCiclo } from "../../../shared/income-entries";
import { caminhoDoPix, etiquetaDoSubtipo, levaAoPix, linhaDaEntrada, tituloDaEntrada } from "./format";

type Props = {
  variableCents: number;
  entradas: Pick<EntradasDoCiclo, "variable" | "reimbursements">;
};

function Linha({ entrada, riscada = false }: { entrada: EntradaDaRenda; riscada?: boolean }) {
  const etiqueta = etiquetaDoSubtipo(entrada);
  const corpo = (
    <>
      <span className="flex min-w-0 flex-col gap-1">
        <span className={riscada ? "text-[15px] font-semibold" : "text-[15px] font-semibold text-ink"}>
          {tituloDaEntrada(entrada)}
        </span>
        <span className="flex items-center gap-2 text-[12px] text-ink-2">
          {linhaDaEntrada(entrada)}
          {etiqueta && (
            <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-extrabold text-primary-ink">
              {etiqueta}
            </span>
          )}
        </span>
      </span>
      <Money cents={entrada.amountCents} struck={riscada} className="text-[15px] font-bold" />
    </>
  );
  const classes = "flex items-center justify-between gap-3 py-3.5 text-inherit no-underline";
  return levaAoPix(entrada.movement) ? (
    <Link to={caminhoDoPix(entrada.transactionId)} className={classes}>
      {corpo}
    </Link>
  ) : (
    <div className={classes}>{corpo}</div>
  );
}

// Renda variável do ciclo: a soma é do servidor; as linhas são as da rota de entradas. Reembolsos, riscados e à parte.
export function VariableIncomeCard({ variableCents, entradas }: Props) {
  return (
    <Card className="flex flex-col pb-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[18px] font-extrabold text-ink">Renda variável</h2>
        <Money cents={variableCents} className="text-[18px] font-extrabold" />
      </div>
      <p className="pt-1 pb-1.5 text-[12px] leading-[1.45] text-ink-2">
        Tudo que entra e não é salário, como 13º, PLR e vendas. Não conta no limite. Transferências entre as
        contas de vocês e reembolsos de terceiros ficam de fora.
      </p>
      {entradas.variable.length === 0 ? (
        <p className="py-3.5 text-[14px] text-ink-2">Nenhuma renda variável neste ciclo.</p>
      ) : (
        <ul>
          {entradas.variable.map((entrada) => (
            <li key={entrada.transactionId} className="border-b border-divider last:border-b-0">
              <Linha entrada={entrada} />
            </li>
          ))}
        </ul>
      )}
      {entradas.reimbursements.length > 0 && (
        <ul className="flex flex-col gap-2 pt-2 pb-3">
          {entradas.reimbursements.map((entrada) => (
            <li key={entrada.transactionId}>
              <HiddenItem reason="reembolso_terceiros">
                <Linha entrada={entrada} riscada />
              </HiddenItem>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
