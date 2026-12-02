import { IconeCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { monthNamePt } from "../../../shared/format/dates";
import { mesSeguinte } from "./view-model";

// Balanço concluído (TASK-0405): no lugar do "Quanto depositar", com o Desfazer.
export function BalanceDoneCard({
  cycleKey,
  ocupado,
  onDesfazer,
}: {
  cycleKey: string;
  ocupado: boolean;
  onDesfazer: () => void;
}) {
  return (
    <Card className="flex flex-col items-center gap-3 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-success-bg text-success-ink">
        <IconeCheck size={26} />
      </span>
      <h2 className="text-[16px] font-extrabold text-ink">Balanço de {monthNamePt(cycleKey)} concluído</h2>
      <p className="text-[14px] text-ink-2">Volta a calcular em {mesSeguinte(cycleKey)}</p>
      <Button variant="secondary" loading={ocupado} onClick={onDesfazer}>
        Desfazer
      </Button>
    </Card>
  );
}
