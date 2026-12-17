import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { GreenTop } from "@/components/ui/green-top";
import { EyeToggle } from "@/components/ui/hide-values";
import { SkeletonCard } from "@/components/ui/skeleton";
import { TopIconButton } from "@/components/ui/top-icon-button";
import type { RendaDoCicloResposta } from "../../../shared/income";
import type { EntradasDoCiclo } from "../../../shared/income-entries";
import { todayInSaoPaulo } from "../../../shared/sao-paulo-date";
import { fetchCycleIncome, fetchCycleIncomeEntries } from "../../api/income";
import { IconeSetaDireita } from "../../components/icons";
import { FixedIncomeCard } from "./FixedIncomeCard";
import { rotuloDoCiclo } from "./format";
import { IncomeTotalCard } from "./IncomeTotalCard";
import { PendingIncomeCard } from "./PendingIncomeCard";
import { VariableIncomeCard } from "./VariableIncomeCard";

const MENSAGEM_JA_CONFIRMADA = "Outra pessoa já confirmou este ciclo.";

type Dados = { renda: RendaDoCicloResposta; entradas: EntradasDoCiclo };

// O ciclo vem de ?ciclo=AAAA-MM (sem ele, o de hoje). A chave remonta a tela na troca: nada de um ciclo sobra no outro.
export function Renda() {
  const [params] = useSearchParams();
  const ciclo = params.get("ciclo");
  return <RendaDoCicloTela key={ciclo} ciclo={ciclo} />;
}

// Tela Renda (TASK-0904), com as setas entre ciclos (TASK-0219). Todos os números vêm do servidor, de duas leituras feitas em paralelo.
// Celular: uma coluna. Tablet: duas (a variável à direita). Desktop: três (Para classificar | rendas fixas | variável).
function RendaDoCicloTela({ ciclo }: { ciclo: string | null }) {
  const navigate = useNavigate();
  const [dados, setDados] = useState<Dados | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setFalhou(false);
    try {
      const [renda, entradas] = await Promise.all([fetchCycleIncome(ciclo), fetchCycleIncomeEntries(ciclo)]);
      setDados({ renda, entradas });
    } catch {
      setFalhou(true);
    }
  }, [ciclo]);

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
        {renda && (
          <>
            <div className="mb-3 flex items-center justify-between gap-3">
              <TopIconButton
                label="Ciclo anterior"
                icon={
                  <span className="inline-flex rotate-180">
                    <IconeSetaDireita />
                  </span>
                }
                disabled={!renda.prevCycleKey}
                onClick={() => renda.prevCycleKey && navigate(`/renda?ciclo=${renda.prevCycleKey}`)}
              />
              <span className="text-balance text-center text-[12px] font-extrabold uppercase tracking-[1.2px] text-white/82">
                {rotuloDoCiclo(renda.cycleKey, renda.startsOn, renda.endsOn)}
              </span>
              <TopIconButton
                label="Próximo ciclo"
                icon={<IconeSetaDireita />}
                disabled={!renda.nextCycleKey}
                onClick={() => renda.nextCycleKey && navigate(`/renda?ciclo=${renda.nextCycleKey}`)}
              />
            </div>
            <IncomeTotalCard {...renda} />
          </>
        )}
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
        <div className="mx-auto grid grid-cols-1 w-full max-w-[1120px] items-start gap-4 px-4 pt-4 pb-8 tablet:grid-cols-2 tablet:px-6 desktop:grid-cols-3">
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
                      cicloFechado={Boolean(renda.nextCycleKey)}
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
