import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextField } from "@/components/ui/text-field";
import type { ParsedBackup } from "../../shared/backup/format";
import {
  LINHAS_DO_AVISO,
  lerBackup,
  mensagemDaLeitura,
  mensagemDaRestauracao,
  type ProgressoDaRestauracao,
  restaurar,
} from "./restore";

const MENSAGEM_FINAL =
  "As chaves das contas Meu Pluggy não vêm no backup: cole de novo em Configurações › Contas Meu Pluggy.";

function dataDoBackup(iso: string): string {
  const d = new Date(iso);
  const f = (opcoes: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", ...opcoes }).format(d);
  return `${f({ day: "2-digit", month: "2-digit", year: "numeric" })} às ${f({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
}

// Restaurar: igual na tela de Dados e no assistente de configuração. aoConcluir (assistente) assume o fim.
export function RestorePanel({ aoConcluir, iterations }: { aoConcluir?: () => void; iterations?: number }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState("");
  const [backup, setBackup] = useState<ParsedBackup | null>(null);
  const [entendi, setEntendi] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [progresso, setProgresso] = useState<ProgressoDaRestauracao | null>(null);
  const [erro, setErro] = useState<{ texto: string; refazer: boolean } | null>(null);
  const [linhasFinais, setLinhasFinais] = useState<number | null>(null);
  const travado = useRef(false);

  async function continuar() {
    if (!arquivo || travado.current) return;
    travado.current = true;
    setLendo(true);
    setErro(null);
    try {
      const bytes = new Uint8Array(await arquivo.arrayBuffer());
      setBackup(await lerBackup(bytes, senha, iterations));
    } catch (falha) {
      setErro({ texto: mensagemDaLeitura(falha), refazer: false });
    } finally {
      travado.current = false;
      setLendo(false);
    }
  }

  async function executar() {
    if (!backup || !entendi || travado.current) return;
    travado.current = true;
    setErro(null);
    try {
      await restaurar(backup, setProgresso);
      if (aoConcluir) aoConcluir();
      else setLinhasFinais(backup.totalRows);
    } catch (falha) {
      const { texto, recusa } = mensagemDaRestauracao(falha);
      setErro({ texto, refazer: !recusa });
    } finally {
      travado.current = false;
      setProgresso(null);
    }
  }

  function cancelar() {
    setBackup(null);
    setEntendi(false);
    setErro(null);
    setSenha("");
  }

  if (linhasFinais !== null) {
    return (
      <Card className="flex flex-col gap-3">
        <h2 className="text-[18px] font-extrabold">Restaurar um backup</h2>
        <p role="status" className="text-[14px] leading-normal text-ink-2">
          Restauração concluída: {linhasFinais} linhas conferidas. {MENSAGEM_FINAL}
        </p>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-[18px] font-extrabold">Restaurar um backup</h2>
      <p className="rounded-card bg-warn-bg p-3 text-[13px] leading-normal text-warn" role="note">
        Restaurar apaga os dados atuais e põe os do arquivo no lugar.
      </p>
      {!backup ? (
        <>
          <div className="flex flex-col gap-2">
            <label htmlFor="arquivo-do-backup" className="text-[13px] text-ink-2">
              Arquivo do backup
            </label>
            <input
              id="arquivo-do-backup"
              type="file"
              onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
              className="text-[14px]"
            />
          </div>
          <TextField
            label="Senha do backup"
            type="password"
            autoComplete="current-password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
          />
          {erro && (
            <p role="alert" className="text-[13px] text-danger">
              {erro.texto}
            </p>
          )}
          <Button full disabled={!arquivo || senha === ""} loading={lendo} onClick={continuar}>
            Continuar
          </Button>
        </>
      ) : (
        <>
          <p className="text-[15px] font-bold">
            Backup de {dataDoBackup(backup.createdAt)} · {backup.totalRows} linhas
          </p>
          {backup.totalRows > LINHAS_DO_AVISO && (
            <p role="note" className="text-[13px] leading-normal text-warn">
              Restaurar {backup.totalRows} linhas usa perto de 3 × {backup.totalRows} das 100 mil escritas por
              dia do plano gratuito. Se passar do limite, a restauração falha e os dados atuais ficam como
              estão. Prefira depois das 21h (horário de Brasília) ou o plano pago.
            </p>
          )}
          <p className="text-[13px] leading-normal text-ink-2">
            Peça para quem divide o app com você não usar durante a restauração.
          </p>
          <label className="flex items-center gap-3 text-[14px]">
            <input type="checkbox" checked={entendi} onChange={(e) => setEntendi(e.target.checked)} />
            Entendi que os dados atuais serão apagados
          </label>
          {progresso && (
            <p role="status" className="text-[13px] text-ink-2">
              {progresso.fase === "preparando"
                ? "Preparando…"
                : progresso.fase === "restaurando"
                  ? `Restaurando… ${progresso.feitas} de ${progresso.total}`
                  : "Conferindo…"}
            </p>
          )}
          {erro && (
            <p role="alert" className="text-[13px] text-danger">
              {erro.texto}
            </p>
          )}
          <Button
            full
            className="bg-danger shadow-none"
            disabled={!entendi}
            loading={progresso !== null}
            onClick={executar}
          >
            {erro?.refazer ? "Tentar de novo" : "Apagar e restaurar"}
          </Button>
          <Button variant="secondary" full disabled={progresso !== null} onClick={cancelar}>
            Cancelar
          </Button>
        </>
      )}
    </Card>
  );
}
