import { GreenTop } from "@/components/ui/green-top";
import { ExportPanel } from "../../backup/ExportPanel";
import { RestorePanel } from "../../backup/RestorePanel";

// Backup e restauração (/configuracoes/dados, TASK-0108): celular uma coluna; tablet e desktop, dois cartões lado a lado.
export function BackupERestauracao() {
  return (
    <>
      <GreenTop
        variant="detail"
        title="Backup e restauração"
        back={{ to: "/configuracoes", label: "Voltar" }}
        overlap
      />
      <div className="px-4 tablet:px-6">
        <div className="mx-auto grid max-w-[1000px] grid-cols-1 items-start gap-4 tablet:grid-cols-2">
          <ExportPanel />
          <RestorePanel />
        </div>
      </div>
    </>
  );
}
