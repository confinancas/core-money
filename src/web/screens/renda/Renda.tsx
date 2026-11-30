import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { GreenTop } from "@/components/ui/green-top";
import { EyeToggle } from "@/components/ui/hide-values";
import { SkeletonCard } from "@/components/ui/skeleton";
import type { RendaDoCicloResposta } from "../../../shared/income";
import type { EntradasDoCiclo } from "../../../shared/income-entries";
import { todayInSaoPaulo } from "../../../shared/sao-paulo-date";
import { fetchCycleIncome, fetchCycleIncomeEntries } from "../../api/income";
import { FixedIncomeCard } from "./FixedIncomeCard";
import { rotuloDoCiclo } from "./format";
import { IncomeTotalCard } from "./IncomeTotalCard";
import { PendingIncomeCard } from "./PendingIncomeCard";
import { VariableIncomeCard } from "./VariableIncomeCard";

const MENSAGEM_JA_CONFIRMADA = "Outra pessoa já confirmou este ciclo.";

type Dados = { renda: RendaDoCicloResposta; entradas: EntradasDoCiclo };

// Tela Renda (TASK-0904): o ciclo atual. Todos os números vêm do servidor, de duas leituras feitas em paralelo.
// Celular: uma coluna. Tablet: duas (a variável à direita). Desktop: três (Para classificar | rendas fixas | variável).
export function Renda() {
  const navigate = useNavigate();
  const [dados, setDados] = useState<Dados | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setFalhou(false);
    try {
      const [renda, entradas] = await Promise.all([fetchCycleIncome(), fetchCycleIncomeEntries()]);
      setDados({ renda, entradas });
    } catch {
      setFalhou(true);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const hoje = todayInSaoPaulo(new Date());
  const renda = dados?.renda;
  const entradas = dados?.entradas;
  const vazio =
    renda !== undefined &&
    entradas !== undefined &&
    renda.fixedIncomes.length === 0 &&
    entradas.pending.count === 0 &&
    entradas.variable.length === 0 &&
    entradas.reimbursements.length === 0;

  const aoMudar = () => {
    setAviso(null);
    void carregar();
  };
  const aoJaConfirmada = () => {
    setAviso(MENSAGEM_JA_CONFIRMADA);
    void carregar();
  };

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="tab"
        eyebrow={renda ? rotuloDoCiclo(renda.cycleKey, renda.startsOn, renda.endsOn) : undefined}
        title="Renda"
        actions={
          <>
            <Link
              to="/renda/fixa"
              className="flex min-h-11 items-center rounded-full border border-white/30 bg-white/18 px-4 text-[12px] font-extrabold uppercase tracking-[1.1px] text-white no-underline"
            >
              Renda fixa
            </Link>
            <EyeToggle />
          </>
        }
      >
        {renda && <IncomeTotalCard {...renda} />}
      </GreenTop>

      {dados === null || renda === undefined || entradas === undefined ? (
        <div className="mx-auto w-full max-w-[1120px] px-4 pt-6 tablet:px-6">
          {falhou ? (
            <ErrorState title="Não deu para carregar a renda." onRetry={() => void carregar()} />
          ) : (
            <SkeletonCard />
          )}
        </div>
      ) : (
        <div className="mx-auto grid w-full max-w-[1120px] items-start gap-4 px-4 pt-4 pb-8 tablet:grid-cols-2 tablet:px-6 desktop:grid-cols-3">
          {aviso && (
            <p
              role="status"
              className="rounded-field bg-warn-bg px-4 py-3 text-[14px] text-warn tablet:col-span-2 desktop:col-span-3"
            >
              {aviso}
            </p>
          )}
          {vazio ? (
            <Card className="flex flex-col gap-3 tablet:col-span-2 desktop:col-span-3">
              <p className="text-[15px] text-ink">
                Cadastre a renda fixa de vocês para o app saber o que esperar.
              </p>
              <Button variant="secondary" onClick={() => navigate("/renda/fixa?nova=1")}>
                Cadastrar renda fixa
              </Button>
            </Card>
          ) : (
            <>
              <div className="flex min-w-0 flex-col gap-4 desktop:contents">
                <PendingIncomeCard pending={entradas.pending} />
                <div className="flex min-w-0 flex-col gap-4">
                  {renda.fixedIncomes.map((fixa) => (
                    <FixedIncomeCard
                      key={fixa.id}
                      renda={fixa}
                      inicioDoCiclo={renda.startsOn}
                      hoje={hoje}
                      aoMudar={aoMudar}
                      aoJaConfirmada={aoJaConfirmada}
                    />
                  ))}
                </div>
              </div>
              <VariableIncomeCard variableCents={renda.variableCents} entradas={entradas} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
