import { IconeCartao } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import type { ResumoDoDeposito } from "../../../shared/api/payables";
import { faltaOuSobra, textoDosSaldos } from "./view-model";

type Deposito = NonNullable<ResumoDoDeposito["deposit"]>;

// "Quanto depositar" (TASK-0405): pendentes − saldo + cheque especial, e o botão que conclui o balanço.
export function DepositCard({
  deposit,
  hoje,
  ocupado,
  onConcluir,
}: {
  deposit: Deposito;
  hoje: string;
  ocupado: boolean;
  onConcluir: () => void;
}) {
  const resultado = faltaOuSobra(deposit.neededCents);
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-primary">
          <IconeCartao size={20} />
        </span>
        <h2 className="text-[16px] font-extrabold text-ink">Quanto depositar</h2>
      </div>
      <Linha rotulo="Contas pendentes, com faturas fechadas" cents={deposit.pendingCents} />
      <Linha rotulo="− Saldo nas contas" cents={deposit.balanceCents} />
      <Linha rotulo="+ Cheque especial usado" cents={deposit.overdraftCents} />
      <hr className="border-divider" />
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14px] font-bold text-ink">{resultado.rotulo}</span>
        <Money
          cents={resultado.cents}
          className={`text-[30px] font-extrabold ${resultado.sobra ? "text-[#17804F]" : "text-[#E5484D]"}`}
        />
      </div>
      <p className="text-[12px] text-ink-2">
        {textoDosSaldos(deposit.balancesAt, deposit.balanceBanks, hoje)}
      </p>
      <Button full loading={ocupado} onClick={onConcluir}>
        Concluir balanço do mês
      </Button>
      <p className="text-center text-[12px] text-ink-2">Toque depois de fazer a transferência</p>
    </Card>
  );
}

function Linha({ rotulo, cents }: { rotulo: string; cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[14px] text-ink-2">
      <span>{rotulo}</span>
      <Money cents={cents} className="font-bold text-ink" />
    </div>
  );
}
