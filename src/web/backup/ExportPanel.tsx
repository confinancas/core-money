import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextField } from "@/components/ui/text-field";
import { brand } from "../../shared/brand";
import { mensagemDoErro } from "../lib/api";
import { montarBackup, type ProgressoDaExportacao, SENHA_MINIMA } from "./export";

function baixar(nome: string, bytes: Uint8Array<ArrayBuffer>): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

type Pronto = { nome: string; linhas: number; bytes: Uint8Array<ArrayBuffer> };

// Fazer backup: a senha fica no aparelho; o arquivo sai cifrado.
export function ExportPanel({ iterations }: { iterations?: number }) {
  const [senha, setSenha] = useState("");
  const [repita, setRepita] = useState("");
  const [progresso, setProgresso] = useState<ProgressoDaExportacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pronto, setPronto] = useState<Pronto | null>(null);
  const travado = useRef(false);
  const tamanhoOk = senha.length >= SENHA_MINIMA;
  const iguaisOk = senha !== "" && senha === repita;
  const podeCompartilhar =
    pronto !== null &&
    typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [new File([pronto.bytes], pronto.nome)] });

  async function gerar() {
    if (travado.current) return;
    travado.current = true;
    setErro(null);
    setPronto(null);
    try {
      const feito = await montarBackup({ senha, aoProgredir: setProgresso, iterations });
      baixar(feito.nome, feito.bytes);
      setPronto(feito);
      setSenha("");
      setRepita("");
    } catch (falha) {
      setErro(mensagemDoErro(falha));
    } finally {
      travado.current = false;
      setProgresso(null);
    }
  }

  async function compartilhar() {
    if (!pronto) return;
    try {
      await navigator.share({ files: [new File([pronto.bytes], pronto.nome)] });
    } catch {
      // cancelado pela pessoa
    }
  }

  const regra = (ok: boolean, texto: string) => (
    <li className={ok ? "text-primary" : "text-ink-2"}>
      {ok ? "✓" : "○"} {texto}
    </li>
  );

  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-[18px] font-extrabold">Fazer backup</h2>
      <p className="text-[14px] leading-normal text-ink-2">
        Um arquivo com todos os dados do {brand.name}: contas, transações, categorias, regras, renda,
        conversas da assistente e configurações. Ficam de fora as chaves das APIs e os aparelhos.
      </p>
      <TextField
        label="Senha do backup"
        type="password"
        autoComplete="new-password"
        value={senha}
        onChange={(e) => setSenha(e.target.value)}
      />
      <TextField
        label="Repita a senha"
        type="password"
        autoComplete="new-password"
        value={repita}
        onChange={(e) => setRepita(e.target.value)}
      />
      <ul className="flex flex-col gap-1 text-[13px]">
        {regra(tamanhoOk, `Pelo menos ${SENHA_MINIMA} caracteres`)}
        {regra(iguaisOk, "As duas senhas são iguais")}
      </ul>
      <p className="text-[13px] leading-normal text-ink-2">
        Sem a senha, ninguém abre o arquivo, nem vocês. Guarde num gerenciador de senhas.
      </p>
      {progresso && (
        <p role="status" className="text-[13px] text-ink-2">
          {progresso.fase === "lendo"
            ? `Lendo… ${progresso.feitas} de ${progresso.total} linhas`
            : "Cifrando…"}
        </p>
      )}
      {erro && (
        <p role="alert" className="text-[13px] text-danger">
          {erro}
        </p>
      )}
      {pronto && (
        <p role="status" className="text-[13px] text-primary">
          Backup salvo: {pronto.nome} ({pronto.linhas} linhas).
        </p>
      )}
      <Button full disabled={!tamanhoOk || !iguaisOk} loading={progresso !== null} onClick={gerar}>
        Baixar backup
      </Button>
      {podeCompartilhar && (
        <Button variant="secondary" full onClick={compartilhar}>
          Compartilhar arquivo
        </Button>
      )}
    </Card>
  );
}
