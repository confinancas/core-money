import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { ContaPaga, ContaPendente } from "../../../shared/api/payables";

export type ItemDaFolha = { tipo: "pendente"; item: ContaPendente } | { tipo: "paga"; item: ContaPaga };

// Folha de uma conta fixa (TASK-0405): folha de baixo no celular, cartão centrado a partir do tablet. Sem confirm().
export function PayableSheet({
  alvo,
  onFechar,
  onMarcar,
  onDispensar,
  onDesfazer,
  onEditar,
}: {
  alvo: ItemDaFolha | null;
  onFechar: () => void;
  onMarcar: (id: string) => void;
  onDispensar: (id: string) => void;
  onDesfazer: (id: string) => void;
  onEditar: (fixedBillId: string) => void;
}) {
  const item = alvo?.item;
  return (
    <Dialog open={alvo !== null} onOpenChange={(aberto) => !aberto && onFechar()}>
      <DialogContent
        className={cn(
          "inset-x-0 bottom-0 rounded-t-card",
          "tablet:inset-x-auto tablet:bottom-auto tablet:left-1/2 tablet:top-1/2 tablet:w-[440px] tablet:-translate-x-1/2 tablet:-translate-y-1/2 tablet:rounded-card",
        )}
      >
        {alvo && item && (
          <>
            <DialogTitle>{item.label}</DialogTitle>
            <DialogDescription className="mt-1" />
            <div className="mt-5 flex flex-col gap-3">
              {alvo.tipo === "pendente" && alvo.item.paymentMethod !== "cartao" && (
                <Button full onClick={() => onMarcar(item.id)}>
                  Marcar como paga
                </Button>
              )}
              {alvo.tipo === "pendente" && (
                <Button full variant="secondary" onClick={() => onDispensar(item.id)}>
                  Não tem neste mês
                </Button>
              )}
              {alvo.tipo === "paga" && !alvo.item.matched && (
                <Button full variant="secondary" onClick={() => onDesfazer(item.id)}>
                  Desfazer pagamento
                </Button>
              )}
              <Button full variant="secondary" onClick={() => onEditar(item.fixedBillId)}>
                Editar conta fixa
              </Button>
              <Button full variant="secondary" onClick={onFechar}>
                Cancelar
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
