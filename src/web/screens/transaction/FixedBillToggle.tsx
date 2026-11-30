import { useEffect, useState } from "react";
import { ChoiceSheet } from "@/components/settings/ChoiceSheet";
import { fetchFixedBills, setTransactionFixedBill } from "../../api/fixed-bills";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { Switch } from "../../components/ui/switch";

// É conta fixa (TASK-0406): grava na hora, com a chave voltando se o servidor recusa. Ligar cria a conta a partir deste
// pagamento (ou usa a que já tem a mesma chave); "Trocar" liga a outra conta. Desligar pergunta dentro da tela, nunca
// com confirm(). Não aparece em transação oculta nem em pagamento de cartão (quem usa decide).
const ERRO = "Não deu para salvar. Tente de novo.";

type Conta = { id: string; name: string };

export function FixedBillToggle({
  transacaoId,
  fixedBill,
  noCartao,
  aoMudar,
}: {
  transacaoId: string;
  fixedBill: Conta | null;
  noCartao: boolean;
  aoMudar: (conta: Conta | null) => void;
}) {
  const [ligada, setLigada] = useState(fixedBill !== null);
  const [erro, setErro] = useState<string | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  const [trocando, setTrocando] = useState(false);
  const [opcoes, setOpcoes] = useState<{ valor: string; rotulo: string }[]>([]);
  const [escolhida, setEscolhida] = useState("nova");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => setLigada(fixedBill !== null), [fixedBill]);

  async function ligar(destino: string) {
    setErro(null);
    setSalvando(true);
    try {
      const resposta = await setTransactionFixedBill(transacaoId, destino);
      setLigada(true);
      aoMudar(resposta.fixedBill);
    } catch {
      setLigada(fixedBill !== null);
      setErro(ERRO);
    } finally {
      setSalvando(false);
      setTrocando(false);
    }
  }

  async function desligar(escopo: "transacao" | "conta") {
    setPerguntando(false);
    setErro(null);
    setLigada(false);
    try {
      await setTransactionFixedBill(transacaoId, null, escopo);
      aoMudar(null);
    } catch {
      setLigada(true);
      setErro(ERRO);
    }
  }

  function aoAlternar(proxima: boolean) {
    if (proxima) {
      setLigada(true);
      void ligar("nova");
    } else {
      setPerguntando(true);
    }
  }

  async function abrirTroca() {
    setErro(null);
    try {
      const contas = await fetchFixedBills();
      setOpcoes([
        { valor: "nova", rotulo: "Nova conta fixa" },
        ...contas.map((conta) => ({ valor: conta.id, rotulo: conta.name })),
      ]);
      setEscolhida(fixedBill?.id ?? "nova");
      setTrocando(true);
    } catch {
      setErro(ERRO);
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-extrabold text-ink">É conta fixa</h2>
          <p className="mt-1 text-[12px] leading-[1.5] text-ink-2">
            Entra em Contas do mês e na previsão do próximo mês. Os próximos pagamentos iguais entram
            sozinhos.
          </p>
        </div>
        <Switch checked={ligada} onCheckedChange={aoAlternar} label="É conta fixa" />
      </div>
      {ligada && fixedBill !== null && (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 break-words text-[13px] font-semibold text-ink">Conta: {fixedBill.name}</p>
          <button
            type="button"
            onClick={() => void abrirTroca()}
            className="min-h-11 shrink-0 px-2 text-[13px] font-extrabold text-primary"
          >
            Trocar
          </button>
        </div>
      )}
      {ligada && noCartao && (
        <p className="text-[12px] leading-[1.5] text-ink-2">
          Não soma de novo no quanto depositar: já está na fatura.
        </p>
      )}
      {erro !== null && (
        <p role="alert" className="text-[13px] text-danger">
          {erro}
        </p>
      )}

      <Dialog open={perguntando} onOpenChange={(aberto) => !aberto && setPerguntando(false)}>
        <DialogContent className="inset-x-0 bottom-0 rounded-t-card tablet:inset-x-auto tablet:bottom-auto tablet:left-1/2 tablet:top-1/2 tablet:w-[440px] tablet:-translate-x-1/2 tablet:-translate-y-1/2 tablet:rounded-card">
          <DialogTitle>{fixedBill?.name ?? "Esta conta"} deixa de ser conta fixa?</DialogTitle>
          <DialogDescription className="mt-2">
            Sai de Contas do mês e da previsão, e as próximas não entram mais.
          </DialogDescription>
          <div className="mt-6 flex flex-col gap-3 tablet:flex-row tablet:justify-end">
            <Button variant="secondary" onClick={() => setPerguntando(false)}>
              Cancelar
            </Button>
            <Button variant="secondary" onClick={() => void desligar("transacao")}>
              Só este pagamento
            </Button>
            <Button onClick={() => void desligar("conta")}>Deixar de ser</Button>
          </div>
        </DialogContent>
      </Dialog>

      <ChoiceSheet
        aberto={trocando}
        titulo="Trocar conta"
        descricao="Escolha a conta fixa deste pagamento."
        nomeDoGrupo="Conta fixa"
        opcoes={opcoes}
        escolhido={escolhida}
        onEscolher={setEscolhida}
        onSalvar={() => void ligar(escolhida)}
        onCancelar={() => setTrocando(false)}
        salvando={salvando}
        erro={null}
        rotulos
      />
    </Card>
  );
}
