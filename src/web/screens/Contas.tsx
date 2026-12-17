import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { GlassBubble } from "@/components/ui/glass-bubble";
import { GreenTop } from "@/components/ui/green-top";
import { EyeToggle } from "@/components/ui/hide-values";
import { SkeletonCard } from "@/components/ui/skeleton";
import type { RespostaDasContas, ResumoDoDeposito } from "../../shared/api/payables";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import {
  closeBalance,
  fetchDepositSummary,
  fetchPayables,
  markOccurrencePaid,
  reopenBalance,
  skipOccurrence,
  unmarkOccurrencePaid,
} from "../api/payables";
import { BalanceDoneCard } from "./contas/BalanceDoneCard";
import { DepositCard } from "./contas/DepositCard";
import { type ItemDaFolha, PayableSheet } from "./contas/PayableSheet";
import { PaidList, PendingList } from "./contas/PayablesList";
import { type Paga, type Pendente, textoDePagas, textoDePendentes, tituloDoCiclo } from "./contas/view-model";

// Tela Contas do mês (TASK-0405): quanto depositar, as contas pendentes e pagas e o balanço do ciclo. Celular: uma
// coluna; tablet: depósito | listas; desktop: depósito | pendentes | pagas.
export function Contas() {
  const navegar = useNavigate();
  const [resumo, setResumo] = useState<ResumoDoDeposito | null>(null);
  const [contas, setContas] = useState<RespostaDasContas | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [erro, setErro] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [folha, setFolha] = useState<ItemDaFolha | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([fetchDepositSummary(), fetchPayables()]);
      setResumo(r);
      setContas(c);
      setFalhou(false);
    } catch {
      setFalhou(true);
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Otimista: aplica já, e se a chamada falhar volta ao que era e avisa. Depois, relê o resumo e as listas.
  async function agir(aplicar: () => void, chamar: () => Promise<unknown>) {
    const antes = { resumo, contas };
    setErro(false);
    setOcupado(true);
    aplicar();
    try {
      await chamar();
    } catch {
      setResumo(antes.resumo);
      setContas(antes.contas);
      setErro(true);
    } finally {
      setOcupado(false);
      void carregar();
    }
  }

  const marcarDeposito = (balanceClosedAt: string | null) =>
    setResumo((r) => (r?.deposit ? { ...r, deposit: { ...r.deposit, balanceClosedAt } } : r));

  const tirarDasPendentes = (id: string): Pendente | undefined => contas?.pending.find((p) => p.id === id);

  function moverParaPagas(id: string) {
    const item = tirarDasPendentes(id);
    if (item?.kind !== "conta") return;
    const paga: Paga = {
      kind: "conta",
      id,
      fixedBillId: item.fixedBillId,
      label: item.label,
      paidOn: todayInSaoPaulo(new Date()),
      paymentMethod: item.paymentMethod,
      matched: false,
      amountCents: item.amountCents,
    };
    setContas(
      (c) => c && semContar({ ...c, pending: c.pending.filter((p) => p.id !== id), paid: [paga, ...c.paid] }),
    );
  }

  const removerDe = (lista: "pending" | "paid", id: string) =>
    setContas((c) => c && semContar({ ...c, [lista]: c[lista].filter((p) => p.id !== id) }));

  function aoToque(item: Pendente | Paga) {
    if (item.kind === "fatura") navegar(`/cartoes/${encodeURIComponent(item.cardId)}`);
    else setFolha("estimated" in item ? { tipo: "pendente", item } : { tipo: "paga", item });
  }

  if (resumo === null || contas === null) {
    return (
      <section className="flex min-h-dvh flex-col bg-bg">
        <GreenTop variant="tab" title="Contas do mês" actions={<EyeToggle />} overlap />
        <div className="mx-auto w-full max-w-[1120px] px-4 pt-6 tablet:px-6">
          {falhou ? <ErrorState onRetry={() => void carregar()} /> : <SkeletonCard />}
        </div>
      </section>
    );
  }

  const hoje = todayInSaoPaulo(new Date());
  const { cycle, counts } = contas;
  const deposito = resumo.deposit;
  const concluido = deposito?.balanceClosedAt != null;
  const vazio = counts.total === 0;

  return (
    <section className="flex min-h-dvh flex-col bg-bg">
      <GreenTop
        variant="tab"
        eyebrow={tituloDoCiclo(cycle.key, cycle.startsOn, cycle.endsOn)}
        title="Contas do mês"
        actions={<EyeToggle />}
        overlap
      />
      <div className="relative z-10 mx-auto -mt-[76px] grid w-full max-w-[1120px] grid-cols-2 gap-3 px-4 tablet:px-6">
        <GlassBubble>
          <p className="text-[14px] font-extrabold">{textoDePendentes(counts.pending)}</p>
        </GlassBubble>
        <GlassBubble>
          <p className="text-[14px] font-extrabold">{textoDePagas(counts.paid, counts.total)}</p>
        </GlassBubble>
      </div>

      <div className="mx-auto grid grid-cols-1 w-full max-w-[1120px] items-start gap-5 px-4 pt-6 pb-8 tablet:grid-cols-2 tablet:px-6 desktop:grid-cols-3">
        {erro && (
          <p
            role="alert"
            className="rounded-card bg-danger-bg px-4 py-3 text-[14px] text-danger tablet:col-span-2 desktop:col-span-3"
          >
            Não deu para salvar. Tente de novo.
          </p>
        )}
        {deposito &&
          (concluido ? (
            <BalanceDoneCard
              cycleKey={cycle.key}
              ocupado={ocupado}
              onDesfazer={() => void agir(() => marcarDeposito(null), reopenBalance)}
            />
          ) : (
            <DepositCard
              deposit={deposito}
              hoje={hoje}
              ocupado={ocupado}
              onConcluir={() => void agir(() => marcarDeposito(new Date().toISOString()), closeBalance)}
            />
          ))}
        <div className="flex flex-col gap-5 desktop:contents">
          <div className="flex flex-col gap-5">
            {vazio ? (
              <EmptyState
                title="Nenhuma conta neste ciclo"
                description='Abra um pagamento em "Ver pagamentos do ciclo" e ligue "É conta fixa". Ele entra aqui, e os próximos entram sozinhos.'
              />
            ) : (
              <PendingList
                itens={contas.pending}
                pagas={counts.paid}
                total={counts.total}
                hoje={hoje}
                onToque={aoToque}
              />
            )}
          </div>
          <div className="flex flex-col gap-5">
            <PaidList itens={contas.paid} onToque={aoToque} />
            <Link
              to="/contas/pagamentos"
              className="flex min-h-11 items-center justify-center text-[14px] font-bold text-primary"
            >
              Ver pagamentos do ciclo
            </Link>
            <Button variant="secondary" full onClick={() => navegar("/contas/nova")}>
              + Adicionar conta fixa
            </Button>
          </div>
        </div>
      </div>

      <PayableSheet
        alvo={folha}
        onFechar={() => setFolha(null)}
        onEditar={(id) => navegar(`/contas/${encodeURIComponent(id)}`)}
        onMarcar={(id) => {
          setFolha(null);
          void agir(
            () => moverParaPagas(id),
            () => markOccurrencePaid(id),
          );
        }}
        onDispensar={(id) => {
          setFolha(null);
          void agir(
            () => removerDe("pending", id),
            () => skipOccurrence(id),
          );
        }}
        onDesfazer={(id) => {
          setFolha(null);
          void agir(
            () => removerDe("paid", id),
            () => unmarkOccurrencePaid(id),
          );
        }}
      />
    </section>
  );
}

const semContar = (c: RespostaDasContas): RespostaDasContas => ({
  ...c,
  counts: { pending: c.pending.length, paid: c.paid.length, total: c.pending.length + c.paid.length },
});
