import { useState } from "react";
import { apagarDespesa } from "../../api/transactions";
import { Button } from "../../components/ui/button";
import { useConfirm } from "../../components/ui/confirm-dialog";

// Apagar a despesa lançada à mão (TASK-0223): é a única que se apaga; a do banco se oculta.
export function ApagarDespesa({ transacaoId, aoApagar }: { transacaoId: string; aoApagar: () => void }) {
  const confirmar = useConfirm();
  const [apagando, setApagando] = useState(false);
  const [falhou, setFalhou] = useState(false);

  async function apagar() {
    const certeza = await confirmar({
      title: "Apagar esta despesa?",
      description: "Ela sai dos gastos e dos totais. Para ter de volta, é preciso lançar de novo.",
      confirmLabel: "Apagar",
      tone: "danger",
    });
    if (!certeza) return;
    setApagando(true);
    setFalhou(false);
    try {
      await apagarDespesa(transacaoId);
      aoApagar();
    } catch {
      setApagando(false);
      setFalhou(true);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button variant="secondary" full onClick={() => void apagar()} loading={apagando}>
        Apagar despesa
      </Button>
      {falhou && (
        <p role="alert" className="text-[13px] text-danger">
          Não deu para apagar. Tente de novo.
        </p>
      )}
    </div>
  );
}
