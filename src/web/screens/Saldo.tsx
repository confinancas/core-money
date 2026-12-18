import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  type ContaComSaldo,
  chequeEspecialDe,
  nomesDasContas,
  type ResumoDosSaldos,
  resumoDosSaldos,
} from "../../shared/saldos";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { fetchSaldos } from "../api/saldos";
import { Card } from "../components/ui/card";
import { EmptyState } from "../components/ui/empty-state";
import { ErrorState } from "../components/ui/error-state";
import { GreenTop } from "../components/ui/green-top";
import { Money } from "../components/ui/money";
import { SkeletonCard } from "../components/ui/skeleton";
import { textoDosSaldos } from "./contas/view-model";

const COR_NEGATIVA = "#E5484D";

type Estado = { tipo: "carregando" } | { tipo: "erro" } | { tipo: "pronto"; contas: ContaComSaldo[] };

// Saldo em conta (TASK-0225): o total das correntes, cada conta, o que está guardado e, quando uma conta está no cheque
// especial, as transferências que a tiram dele com o dinheiro parado em outra.
export function Saldo() {
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });

  const carregar = useCallback(async () => {
    setEstado({ tipo: "carregando" });
    try {
      setEstado({ tipo: "pronto", contas: (await fetchSaldos()).accounts });
    } catch {
      setEstado({ tipo: "erro" });
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const contas = estado.tipo === "pronto" ? estado.contas : null;
  const resumo = contas ? resumoDosSaldos(contas) : null;

  let corpo: ReactNode;
  if (estado.tipo === "carregando") {
    corpo = (
      <div className="flex flex-col gap-4">
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  } else if (estado.tipo === "erro") {
    corpo = <ErrorState title="Não deu para carregar os saldos." onRetry={() => void carregar()} />;
  } else if (contas === null || resumo === null || contas.length === 0) {
    corpo = <EmptyState title="Nenhuma conta com saldo conectada." />;
  } else {
    const nomes = nomesDasContas(contas);
    const correntes = contas.filter((conta) => conta.kind === "corrente");
    const guardadas = contas.filter((conta) => conta.kind !== "corrente" && conta.balanceCents > 0);
    const maisRecente = contas.reduce((m, conta) => (conta.balanceAt > m ? conta.balanceAt : m), "");
    corpo = (
      <div className="flex flex-col gap-4">
        {resumo.transferencias.length > 0 && <Cobertura resumo={resumo} nomes={nomes} />}
        <ListaDeContas titulo="Contas correntes" contas={correntes} nomes={nomes} />
        {guardadas.length > 0 && (
          <ListaDeContas titulo="Guardado em poupança e caixinhas" contas={guardadas} nomes={nomes} />
        )}
        <p className="px-1 text-[12px] text-ink-2">
          {textoDosSaldos(maisRecente, [], todayInSaoPaulo())}. Investimentos ficam de fora.
        </p>
      </div>
    );
  }

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop variant="detail" title="Saldo em conta" back={{ to: "/inicio", label: "Voltar" }}>
        {resumo && (
          <div className="mx-auto max-w-[760px]">
            <p className="text-[13px] font-semibold text-white/82">
              Contas correntes, já descontado o cheque especial
            </p>
            <Money cents={resumo.saldoCents} className="text-[34px] font-extrabold" />
          </div>
        )}
      </GreenTop>
      <div className="mx-auto w-full max-w-[808px] px-4 pt-5 pb-8 tablet:px-6">{corpo}</div>
    </section>
  );
}

// O asterisco do Início, por extenso: de onde transferir, quanto e o que sobra no cheque especial.
function Cobertura({ resumo, nomes }: { resumo: ResumoDosSaldos; nomes: Map<string, string> }) {
  const sai = resumo.restanteCents === 0;
  return (
    <Card className="flex flex-col gap-3 border-2 border-primary-soft">
      <h2 className="text-[16px] font-extrabold text-ink">
        ✱ {sai ? "Dá para sair do cheque especial" : "Dá para diminuir o cheque especial"}
      </h2>
      <p className="text-[13px] text-ink-2">
        O cheque especial cobra juros todo dia. O dinheiro parado em outra conta cobre o negativo sem custo:
      </p>
      <ul className="flex flex-col gap-2">
        {resumo.transferencias.map((t) => (
          <li
            key={`${t.deId}-${t.paraId}`}
            className="flex items-center justify-between gap-3 rounded-[12px] bg-primary-soft px-3 py-2"
          >
            <span className="min-w-0 text-[14px] font-bold break-words text-ink">
              {nomes.get(t.deId)} → {nomes.get(t.paraId)}
            </span>
            <Money cents={t.cents} className="text-[15px] font-extrabold text-[#17804F]" />
          </li>
        ))}
      </ul>
      {!sai && (
        <p className="text-[13px] font-bold" style={{ color: COR_NEGATIVA }}>
          Ainda ficam <Money cents={resumo.restanteCents} /> no cheque especial.
        </p>
      )}
    </Card>
  );
}

function ListaDeContas({
  titulo,
  contas,
  nomes,
}: {
  titulo: string;
  contas: ContaComSaldo[];
  nomes: Map<string, string>;
}) {
  return (
    <Card className="flex flex-col gap-1">
      <h2 className="mb-1 text-[16px] font-extrabold text-ink">{titulo}</h2>
      <ul className="flex flex-col">
        {contas.map((conta) => {
          const cheque = chequeEspecialDe(conta);
          const cents = cheque > 0 ? -cheque : conta.balanceCents;
          return (
            <li key={conta.id} className="flex min-h-11 items-center gap-3 py-2">
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-full"
                style={{ background: conta.bankColor ?? "#9AA5A0" }}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-bold text-ink">{nomes.get(conta.id)}</span>
                <span className="truncate text-[12px] text-ink-2">{conta.connectionLabel}</span>
              </span>
              <span className="flex flex-col items-end">
                <span
                  className="text-[15px] font-extrabold"
                  style={cents < 0 ? { color: COR_NEGATIVA } : undefined}
                >
                  <Money cents={cents} />
                </span>
                {cheque > 0 && (
                  <span className="text-[11px] font-bold" style={{ color: COR_NEGATIVA }}>
                    cheque especial
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
