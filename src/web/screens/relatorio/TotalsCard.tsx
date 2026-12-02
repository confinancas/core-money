import { Card } from "../../components/ui/card";
import { Money } from "../../components/ui/money";
import type { TotaisDoModelo } from "./view-model";

// Bloco 2: Entrou | Gastou | Economizou (ou Gastou a mais, em vermelho).
export function TotalsCard({ totais }: { totais: TotaisDoModelo }) {
  return (
    <Card className="grid grid-cols-3 gap-2">
      <div>
        <p className="text-[12px] font-bold text-ink-2">Entrou</p>
        <p className="text-[18px] font-extrabold text-ink">
          <Money cents={totais.entrou} />
        </p>
      </div>
      <div>
        <p className="text-[12px] font-bold text-ink-2">Gastou</p>
        <p className="text-[18px] font-extrabold text-ink">
          <Money cents={totais.gastou} />
        </p>
      </div>
      <div>
        <p className="text-[12px] font-bold text-ink-2">{totais.economizouRotulo}</p>
        <p className="text-[18px] font-extrabold" style={{ color: totais.economizouCor }}>
          <Money cents={totais.economizou} />
        </p>
      </div>
    </Card>
  );
}
