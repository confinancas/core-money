import { Link } from "react-router";
import { Card } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import type { EntradasDoCiclo } from "../../../shared/income-entries";
import { caminhoDoPix, linhaDoPendente, type OpcaoDoAtalho, tituloDoPendente } from "./format";

const CLASSES = {
  primario: "bg-primary text-white",
  secundario: "border-[1.5px] border-primary text-primary",
  contorno: "border-[1.5px] border-switch-off-border text-ink-nav",
} as const;

function Atalho({
  to,
  variante,
  children,
}: {
  to: string;
  variante: keyof typeof CLASSES;
  children: string;
}) {
  return (
    <Link
      to={to}
      className={`flex min-h-12 items-center justify-center rounded-full px-4 text-center text-[14px] font-extrabold no-underline ${CLASSES[variante]}`}
    >
      {children}
    </Link>
  );
}

// Para classificar: a entrada pendente mais recente e os atalhos para o Pix recebido, com a opção marcada.
export function PendingIncomeCard({ pending }: { pending: EntradasDoCiclo["pending"] }) {
  const entrada = pending.first;
  if (pending.count === 0 || entrada === null) return null;
  const abrir = (opcao: OpcaoDoAtalho) => caminhoDoPix(entrada.transactionId, opcao);

  return (
    <Card className="relative flex flex-col gap-3.5">
      <span className="self-start rounded-full bg-primary-soft px-2.5 py-[5px] text-[11px] font-extrabold uppercase tracking-[1.2px] text-primary">
        Para classificar
      </span>
      <Link
        to={caminhoDoPix(entrada.transactionId)}
        className="flex items-start justify-between gap-3 text-ink no-underline"
      >
        <span className="flex flex-col gap-0.5">
          <span className="text-[18px] font-extrabold">{tituloDoPendente(entrada.movement)}</span>
          <span className="text-[13px] text-ink-3">{linhaDoPendente(entrada)}</span>
        </span>
        <Money cents={entrada.amountCents} className="text-[18px] font-extrabold" />
      </Link>
      <div className="grid grid-cols-2 gap-2">
        <Atalho to={abrir("salario")} variante="primario">
          Parte do salário
        </Atalho>
        <Atalho to={abrir("variavel")} variante="secundario">
          Renda variável
        </Atalho>
      </div>
      <Atalho to={abrir("reembolso")} variante="contorno">
        Ocultar dos cálculos / reembolso de terceiros
      </Atalho>
      <p className="text-[12px] leading-[1.45] text-ink-3">
        Use quando alguém devolve o que você pagou por ela, como a parcela de algo comprado no seu cartão. Não
        conta como renda.
      </p>
      {pending.count > 1 && (
        <Link to="/para-categorizar" className="text-[14px] font-bold text-primary">
          Ver todos os {pending.count} para classificar
        </Link>
      )}
    </Card>
  );
}
