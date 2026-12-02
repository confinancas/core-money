import { MoneyText } from "../../components/ui/money-text";

// Resumo do mês escrito pela IA (TASK-1002). Os valores do texto ficam sensíveis ao olho (MoneyText).
export function SummaryCard({ texto }: { texto: string }) {
  return (
    <section className="rounded-card px-[22px] py-5" style={{ background: "#10261E" }}>
      <h2 className="text-[12px] font-extrabold uppercase tracking-[1.2px]" style={{ color: "#7EE0AF" }}>
        Resumo do mês
      </h2>
      <p className="mt-2 text-[14px] leading-[1.5] text-white">
        <MoneyText texto={texto} />
      </p>
    </section>
  );
}
