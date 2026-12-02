import type { ReactNode } from "react";
import { IconeCheck } from "@/components/icons";
import { Card } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import type { ContaPaga, ContaPendente, FaturaPaga, FaturaPendente } from "../../../shared/api/payables";
import {
  type Paga,
  type Pendente,
  secoesDasPagas,
  secoesDasPendentes,
  subtituloDaPaga,
  subtituloDaPendente,
} from "./view-model";

const TONS = { cinza: "text-ink-2", aviso: "text-[#C27400]", falta: "text-[#E5484D]" } as const;

type Toque = (item: Pendente | Paga) => void;

function Linha({
  nome,
  subtitulo,
  tom,
  cents,
  pago,
  onClick,
}: {
  nome: string;
  subtitulo: string;
  tom?: keyof typeof TONS;
  cents: number;
  pago?: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
      >
        {pago && (
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-success-bg text-[#17804F]">
            <IconeCheck size={16} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold text-ink">{nome}</span>
          <span className={`block text-[12px] ${TONS[tom ?? "cinza"]}`}>{subtitulo}</span>
        </span>
        <Money cents={cents} className="text-[15px] font-bold text-ink" />
      </button>
    </li>
  );
}

function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section aria-label={titulo} className="flex flex-col">
      <h3 className="text-[12px] font-extrabold uppercase tracking-[1px] text-ink-3">{titulo}</h3>
      <ul className="divide-y divide-divider">{children}</ul>
    </section>
  );
}

// Pendentes (TASK-0405): duas seções, "Faturas de cartão" e "Contas fixas"; nenhuma aparece vazia.
export function PendingList({
  itens,
  pagas,
  total,
  hoje,
  onToque,
}: {
  itens: readonly Pendente[];
  pagas: number;
  total: number;
  hoje: string;
  onToque: Toque;
}) {
  const { faturas, contas } = secoesDasPendentes(itens);
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[16px] font-extrabold text-ink">Pendentes</h2>
        <span className="text-[13px] font-semibold text-ink-2">
          {pagas} de {total} pagas
        </span>
      </div>
      {itens.length === 0 && <p className="text-[14px] text-ink-2">Nenhuma conta pendente neste ciclo.</p>}
      {faturas.length > 0 && (
        <Secao titulo="Faturas de cartão">
          {faturas.map((f: FaturaPendente) => {
            const s = subtituloDaPendente(f, hoje);
            return (
              <Linha
                key={f.id}
                nome={f.label}
                subtitulo={s.texto}
                tom={s.tom}
                cents={f.amountCents}
                onClick={() => onToque(f)}
              />
            );
          })}
        </Secao>
      )}
      {contas.length > 0 && (
        <Secao titulo="Contas fixas">
          {contas.map((c: ContaPendente) => {
            const s = subtituloDaPendente(c, hoje);
            return (
              <Linha
                key={c.id}
                nome={c.label}
                subtitulo={s.texto}
                tom={s.tom}
                cents={c.amountCents}
                onClick={() => onToque(c)}
              />
            );
          })}
        </Secao>
      )}
    </Card>
  );
}

// Pagas (some se vazio): as mesmas duas seções, por data de pagamento.
export function PaidList({ itens, onToque }: { itens: readonly Paga[]; onToque: Toque }) {
  if (itens.length === 0) return null;
  const { faturas, contas } = secoesDasPagas(itens);
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-[16px] font-extrabold text-ink">Pagas</h2>
      {faturas.length > 0 && (
        <Secao titulo="Faturas de cartão">
          {faturas.map((f: FaturaPaga) => (
            <Linha
              key={f.id}
              pago
              nome={f.label}
              subtitulo={subtituloDaPaga(f)}
              cents={f.amountCents}
              onClick={() => onToque(f)}
            />
          ))}
        </Secao>
      )}
      {contas.length > 0 && (
        <Secao titulo="Contas fixas">
          {contas.map((c: ContaPaga) => (
            <Linha
              key={c.id}
              pago
              nome={c.label}
              subtitulo={subtituloDaPaga(c)}
              cents={c.amountCents}
              onClick={() => onToque(c)}
            />
          ))}
        </Secao>
      )}
    </Card>
  );
}
