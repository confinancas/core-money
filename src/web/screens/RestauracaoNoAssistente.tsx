import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { PasskeyStep } from "../access/PasskeyStep";
import { RestorePanel } from "../backup/RestorePanel";
import { apiFetch } from "../lib/api";

type Pessoa = { id: string; name: string; role: string };

// Restaurar no assistente de configuração (TASK-0108): o painel, depois "Quem é você?" (uma passkey para quem restaurou)
// e o fim. Os aparelhos não vêm no backup: o outro membro volta por um link de recuperação.
export function RestauracaoNoAssistente({ aoVoltar }: { aoVoltar: () => void }) {
  const [passo, setPasso] = useState<"restaurar" | "quem" | "passkey" | "pronto">("restaurar");
  const [pessoas, setPessoas] = useState<Pessoa[] | null>(null);
  const [falha, setFalha] = useState(false);
  const [escolhida, setEscolhida] = useState<Pessoa | null>(null);

  useEffect(() => {
    if (passo !== "quem") return;
    setFalha(false);
    apiFetch<{ members: Pessoa[] }>("/api/setup/members").then(
      (r) => setPessoas(r.members),
      () => setFalha(true),
    );
  }, [passo]);

  if (passo === "restaurar") {
    return (
      <div className="flex flex-col gap-4">
        <RestorePanel aoConcluir={() => setPasso("quem")} />
        <Button variant="secondary" full onClick={aoVoltar}>
          Voltar
        </Button>
      </div>
    );
  }

  if (passo === "quem") {
    if (falha) return <ErrorState onRetry={() => setPasso("quem")} />;
    return (
      <Card className="flex flex-col gap-4">
        <h1 className="text-[32px] font-extrabold tracking-[-0.5px]">Quem é você?</h1>
        <p className="text-[14px] leading-normal text-ink-2">
          Os dados voltaram. Os aparelhos não vêm no backup: escolha quem você é e crie uma passkey neste
          aparelho.
        </p>
        {(pessoas ?? []).map((p) => (
          <Button
            key={p.id}
            variant="secondary"
            full
            onClick={() => {
              setEscolhida(p);
              setPasso("passkey");
            }}
          >
            {p.name}
          </Button>
        ))}
      </Card>
    );
  }

  if (passo === "passkey" && escolhida) {
    return (
      <PasskeyStep
        entrada={{
          optionsUrl: "/api/setup/claim/options",
          verifyUrl: "/api/setup/claim/verify",
          body: { memberId: escolhida.id },
        }}
        aoCriar={() => setPasso("pronto")}
        aoVoltar={() => setPasso("quem")}
      />
    );
  }

  const outro = (pessoas ?? []).find((p) => p.id !== escolhida?.id);
  return (
    <Card className="flex flex-col gap-4">
      <h1 className="text-[32px] font-extrabold tracking-[-0.5px]">Pronto</h1>
      <p className="text-[14px] leading-normal text-ink-2">
        {outro
          ? `Para ${outro.name} voltar a entrar, gere um link em Configurações › Casal e aparelhos. `
          : ""}
        As chaves não vêm no backup: cole as do Meu Pluggy em Configurações › Contas Meu Pluggy e, se usam a
        voz, a do Google em Configurações › Voz da assistente.
      </p>
      <Button full onClick={() => window.location.assign("/")}>
        Entrar no app
      </Button>
    </Card>
  );
}
