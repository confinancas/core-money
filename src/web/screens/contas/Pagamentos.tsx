import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { GreenTop } from "@/components/ui/green-top";
import { Money } from "@/components/ui/money";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonCard } from "@/components/ui/skeleton";
import type { PagamentoDoCiclo } from "../../../shared/api/fixed-bills";
import { formatDayMonth } from "../../../shared/format/dates";
import { fetchCyclePayments } from "../../api/fixed-bills";

// Pagamentos do ciclo (TASK-0406): as saídas fora do cartão, para abrir um pagamento e ligar "É conta fixa". Compras no
// cartão ficam em Cartões. 50 por página, "Ver mais" pede a seguinte.

type Ciclo = "atual" | "anterior";
const OPCOES = [
  { value: "atual", label: "Este ciclo" },
  { value: "anterior", label: "Ciclo anterior" },
];
const FORMAS: Readonly<Record<string, string>> = {
  boleto: "Boleto",
  debito: "Débito",
  outro: "Saída",
  pix_enviado: "Pix",
  ted_enviada: "TED",
};

export function Pagamentos() {
  const navegar = useNavigate();
  const [ciclo, setCiclo] = useState<Ciclo>("atual");
  const [itens, setItens] = useState<PagamentoDoCiclo[]>([]);
  const [proximo, setProximo] = useState<string | null>(null);
  const [estado, setEstado] = useState<"carregando" | "pronta" | "falhou">("carregando");
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erroDoMais, setErroDoMais] = useState(false);
  const partida = useRef(0);

  const carregar = useCallback(async (qual: Ciclo) => {
    const esta = ++partida.current;
    setEstado("carregando");
    try {
      const pagina = await fetchCyclePayments(qual, null);
      if (esta !== partida.current) return;
      setItens(pagina.items);
      setProximo(pagina.nextCursor);
      setEstado("pronta");
    } catch {
      if (esta === partida.current) setEstado("falhou");
    }
  }, []);

  useEffect(() => {
    void carregar(ciclo);
    return () => {
      partida.current++;
    };
  }, [ciclo, carregar]);

  async function verMais() {
    if (proximo === null || carregandoMais) return;
    const esta = partida.current;
    setCarregandoMais(true);
    setErroDoMais(false);
    try {
      const pagina = await fetchCyclePayments(ciclo, proximo);
      if (esta !== partida.current) return;
      setItens((atuais) => [...atuais, ...pagina.items]);
      setProximo(pagina.nextCursor);
    } catch {
      setErroDoMais(true);
    } finally {
      setCarregandoMais(false);
    }
  }

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="form"
        title="Pagamentos do ciclo"
        close={{ to: "/contas", label: "Fechar", aoClicar: () => navegar("/contas") }}
        overlap
      />
      <div className="mx-auto -mt-11 flex w-full max-w-[720px] flex-col gap-4 px-4 pb-8 tablet:px-6">
        <Card className="flex flex-col gap-3">
          <Segmented
            label="Ciclo"
            options={OPCOES}
            value={ciclo}
            onChange={(valor) => setCiclo(valor as Ciclo)}
          />
          <p className="text-[12px] leading-[1.5] text-ink-2">
            Abra um pagamento e ligue "É conta fixa" para ele entrar em Contas do mês e na previsão. Compras
            no cartão ficam em Cartões.
          </p>
        </Card>

        {estado === "carregando" && <SkeletonCard />}
        {estado === "falhou" && (
          <ErrorState title="Não deu para carregar os pagamentos." onRetry={() => void carregar(ciclo)} />
        )}
        {estado === "pronta" && itens.length === 0 && <EmptyState title="Nenhum pagamento neste ciclo." />}
        {estado === "pronta" && itens.length > 0 && (
          <Card className="flex flex-col py-2">
            <ul className="flex flex-col divide-y divide-divider">
              {itens.map((item) => (
                <li key={item.transactionId}>
                  <Link
                    to={item.detailPath}
                    className="flex min-h-14 items-center justify-between gap-3 py-2 text-ink"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[15px] font-bold">{item.title}</span>
                      <span className="block text-[12px] text-ink-3">
                        {[
                          formatDayMonth(item.localDate),
                          FORMAS[item.movement] ?? "Saída",
                          item.institutionName,
                        ]
                          .filter((parte) => parte !== null && parte !== "")
                          .join(" · ")}
                      </span>
                      {(item.fixedBill !== null || item.isCardPayment) && (
                        <span className="mt-1 inline-block rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-extrabold text-primary-ink">
                          {item.isCardPayment ? "Pagamento de cartão" : "Conta fixa"}
                        </span>
                      )}
                    </span>
                    <Money
                      cents={Math.abs(item.amountCents)}
                      className="shrink-0 text-[15px] font-extrabold"
                    />
                  </Link>
                </li>
              ))}
            </ul>
            {proximo !== null && (
              <div className="flex flex-col items-center gap-2 pt-3">
                {erroDoMais && (
                  <p role="alert" className="text-[13px] text-danger">
                    Não deu para carregar os pagamentos.
                  </p>
                )}
                <Button variant="secondary" loading={carregandoMais} onClick={() => void verMais()}>
                  Ver mais
                </Button>
              </div>
            )}
          </Card>
        )}
      </div>
    </section>
  );
}
