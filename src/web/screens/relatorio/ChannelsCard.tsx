import { Link, useNavigate } from "react-router";
import type { RelatorioDoCiclo } from "../../../shared/api/reports";
import { formatMoney } from "../../../shared/money";
import { StackedBar } from "../../components/charts/StackedBar";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Money } from "../../components/ui/money";
import { MoneyText } from "../../components/ui/money-text";
import { COR_AVISO, detalheDoPix, textoVerTodosOsPix } from "./view-model";

// Bloco 5: cartão × fora do cartão (Pix não pontua) e a prévia dos maiores Pix.
export function ChannelsCard({
  canais,
  topPix,
  cycleKey,
}: {
  canais: RelatorioDoCiclo["channels"];
  topPix: RelatorioDoCiclo["topPix"];
  cycleKey: string;
}) {
  const navegar = useNavigate();
  const semPix = canais.pixCount === 0;
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-[16px] font-extrabold text-ink">Cartão vs. fora do cartão</h2>
      <StackedBar
        segments={[
          { key: "cartao", value: canais.cardCents, color: "#0E9A63" },
          { key: "pix", value: canais.pixCents, color: "#F7931E" },
        ]}
        ariaLabel="Cartão e Pix, em proporção"
      />
      {semPix ? (
        <p className="text-[13px] text-ink-2">Nenhum Pix neste ciclo.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-[12px] font-bold text-ink-2">No cartão · {canais.cardPct}%</p>
              <p className="text-[18px] font-extrabold text-ink">
                <Money cents={canais.cardCents} />
              </p>
            </div>
            <div>
              <p className="text-[12px] font-bold text-ink-2">Pix · {canais.pixPct}%</p>
              <p className="text-[18px] font-extrabold" style={{ color: COR_AVISO }}>
                <Money cents={canais.pixCents} />
              </p>
            </div>
          </div>
          <p className="text-[12px] text-ink-2">
            <MoneyText texto={formatMoney(canais.pixCents)} /> sem pontuar. Não conta pagamento de fatura nem
            transferência entre contas.
          </p>
          <h3 className="text-[13px] font-extrabold text-ink">Pix do mês · maior para o menor</h3>
          <ul>
            {topPix.map((p) => {
              const detalhe = detalheDoPix(p);
              return (
                <li key={p.id} className="border-b border-divider last:border-b-0">
                  <Link
                    to={`/pix/${p.id}`}
                    className="flex min-h-11 items-center gap-3 py-2 text-ink no-underline"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[14px] font-bold">{p.name}</span>
                      <span
                        className="text-[12px] text-ink-2"
                        style={detalhe.aceita ? { color: COR_AVISO } : undefined}
                      >
                        {detalhe.texto}
                      </span>
                    </span>
                    <Money cents={p.amountCents} className="text-[14px] font-extrabold" />
                  </Link>
                </li>
              );
            })}
          </ul>
          <Button variant="secondary" onClick={() => navegar(`/pix-do-mes/${cycleKey}`)}>
            {textoVerTodosOsPix(canais.pixCount)}
          </Button>
        </>
      )}
    </Card>
  );
}
