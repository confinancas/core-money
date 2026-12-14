import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// O "?" ao lado do limite: o banco manda pelo Open Finance o limite total aprovado, e não o limite que a pessoa
// ajustou para baixo no app do banco. Por isso o limite e o disponível podem passar dos do banco.
export function AjudaDoLimite() {
  // O Trigger do Radix devolve o foco ao "?" quando o modal fecha.
  return (
    <Dialog>
      <DialogTrigger
        aria-label="Sobre o limite"
        className="-my-3 -mr-3 inline-flex size-11 items-center justify-center focus-visible:outline-white"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-5 items-center justify-center rounded-full border border-white/60 text-[12px] font-extrabold"
        >
          ?
        </span>
      </DialogTrigger>
      <DialogContent
        className={cn(
          "inset-x-0 bottom-0 max-h-[90dvh] overflow-y-auto rounded-t-card",
          "tablet:inset-x-auto tablet:bottom-auto tablet:left-1/2 tablet:top-1/2 tablet:w-[520px] tablet:-translate-x-1/2 tablet:-translate-y-1/2 tablet:rounded-card",
        )}
      >
        <DialogTitle>Sobre o limite</DialogTitle>
        <DialogDescription className="mt-2">É o limite total que o banco informa.</DialogDescription>
        <div className="mt-5 flex flex-col gap-3 text-[14px] leading-normal text-ink">
          <p>
            Se você ajustou o limite do cartão para um valor mais baixo no app do banco, o limite e o
            disponível daqui podem ficar maiores que os de lá.
          </p>
          <p>O banco envia o limite total aprovado, e não o valor que você escolheu usar.</p>
          <p className="text-ink-2">O limite usado não muda: é o mesmo nos dois lugares.</p>
        </div>
        <div className="mt-6 flex justify-end">
          <DialogClose asChild>
            <Button variant="secondary">Fechar</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
