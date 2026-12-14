// Fila Para categorizar (TASK-0304): textos e caminhos puros, compartilhados entre o servidor (que monta o item da
// API) e a tela. Nada aqui lê o banco. Os textos seguem o protótipo ParaCategorizar.dc.html e a spec da task.

import { type AiConfidence, suggestionText } from "./categorization";
export const FILTROS_DA_FILA = ["todos", "pix", "cartao", "entradas"] as const;
export type FiltroDaFila = (typeof FILTROS_DA_FILA)[number];

export const TIPOS_DA_LINHA = ["cartao", "pix", "entrada", "outro"] as const;
export type TipoDaLinha = (typeof TIPOS_DA_LINHA)[number];

// Título: o nome próprio da transação, senão "Pix para <NOME>" etc. conforme o movimento, senão a descrição original.
export function tituloDaLinha(linha: {
  movement: string;
  customName: string | null;
  counterpartyName: string | null;
  originalDescription: string;
}): string {
  const nomeProprio = linha.customName?.trim();
  if (nomeProprio) return nomeProprio;
  const contraparte = linha.counterpartyName?.trim();
  const prefixo: Record<string, string> = {
    pix_enviado: "Pix para",
    ted_enviada: "TED para",
    pix_recebido: "Pix de",
    ted_recebida: "TED de",
  };
  const p = prefixo[linha.movement];
  if (p !== undefined && contraparte) return `${p} ${contraparte}`;
  return linha.originalDescription.trim();
}

// "Hoje", "Ontem" ou dd/mm, pela data de calendário de São Paulo (AAAA-MM-DD) de hoje.
export function rotuloDaData(dataLocal: string, hoje: string): string {
  if (dataLocal === hoje) return "Hoje";
  const ontem = new Date(`${hoje}T12:00:00Z`);
  ontem.setUTCDate(ontem.getUTCDate() - 1);
  if (dataLocal === ontem.toISOString().slice(0, 10)) return "Ontem";
  const [, mes, dia] = dataLocal.split("-");
  return `${dia}/${mes}`;
}

export const ROTULO_DO_MOVIMENTO: Record<string, string> = {
  pix_enviado: "Pix",
  ted_enviada: "TED",
  pix_recebido: "Pix recebido",
  ted_recebida: "TED recebida",
  debito: "Débito",
  boleto: "Boleto",
  outro: "Outra saída",
};

// Linha de detalhe: data · tipo · banco. Cartão: "06/10 · cartão Itaú". Sem banco, sem o último pedaço.
export function linhaDeDetalhe(entrada: {
  dataLocal: string;
  hoje: string;
  movement: string;
  cartao: boolean;
  banco: string | null;
}): string {
  const data = rotuloDaData(entrada.dataLocal, entrada.hoje);
  const banco = entrada.banco?.trim() ? entrada.banco.trim() : null;
  if (entrada.cartao) {
    return banco ? `${data} · cartão ${banco}` : `${data} · cartão`;
  }
  const tipo = ROTULO_DO_MOVIMENTO[entrada.movement] ?? "Outra saída";
  return banco ? `${data} · ${tipo} · ${banco}` : `${data} · ${tipo}`;
}

// Caminho do detalhe (TASK-0403, 0404 e 0903). Cartão, débito, boleto e outra saída vão a /compras; Pix e TED
// enviados a /pix; entradas a /pix-recebido.
export function caminhoDoDetalhe(entrada: { id: string; tipo: TipoDaLinha; movement: string }): string {
  const id = encodeURIComponent(entrada.id);
  if (entrada.tipo === "entrada") return `/pix-recebido/${id}`;
  if (entrada.movement === "pix_enviado" || entrada.movement === "ted_enviada") return `/pix/${id}`;
  return `/compras/${id}`;
}

// Entradas: a opção da IA vira o texto da sugestão. "salario" é a parte do salário (com a renda fixa).
const ROTULO_DA_OPCAO: Record<string, string> = {
  salario: "Parte do salário",
  variavel: "Renda variável",
  reembolso: "Reembolso de terceiros",
  transferencia: "Transferência entre vocês",
};
export const OPCAO_DA_RENDA: Record<string, string> = {
  parte_salario: "salario",
  variavel: "variavel",
  reembolso: "reembolso",
  transferencia: "transferencia",
};

export function rotuloDaOpcaoDeRenda(opcao: string): string | null {
  return ROTULO_DA_OPCAO[opcao] ?? null;
}

// Subtipo de uma entrada sugerida (sem renda fixa): o rótulo que a tela mostra depois da opção.
const ROTULO_DO_SUBTIPO: Record<string, string> = {
  venda: "Venda",
  rendimento: "Rendimento",
  cashback: "Cashback",
  outro: "Outro",
};

// Texto da sugestão de uma entrada (TASK-0304): "Parte do salário · Salário em dólar · certeza média". A renda fixa
// (ou o subtipo) vem depois da opção; a certeza, pelo texto da TASK-0303. Sem certeza, não há sugestão.
export function textoDaSugestaoDeEntrada(entrada: {
  option: string | null;
  fixedIncomeName: string | null;
  incomeSubtype: string | null;
  confidence: string | null;
  reason: string | null;
}): string | null {
  const opcao = rotuloDaOpcaoDeRenda(entrada.option ?? "");
  if (opcao === null) return null;
  const detalhe = entrada.fixedIncomeName?.trim() || ROTULO_DO_SUBTIPO[entrada.incomeSubtype ?? ""] || null;
  const certeza = suggestionText(entrada.confidence as AiConfidence | null, entrada.reason);
  return [opcao, detalhe, certeza]
    .filter((parte): parte is string => parte !== null && parte !== "")
    .join(" · ");
}

// Cartão da IA (TASK-0304): sem chave do Claude, a tela só oferece colar a chave; com chave, conta as sugestões.
export function cartaoDaIA(entrada: {
  iaAtiva: boolean;
  sugeridas: number;
  total: number;
}): { modo: "sem_ia" } | { modo: "com_ia"; titulo: string; podeAceitar: boolean } {
  if (!entrada.iaAtiva) return { modo: "sem_ia" };
  if (entrada.sugeridas > 0) {
    return {
      modo: "com_ia",
      titulo: `A IA sugeriu ${entrada.sugeridas} de ${entrada.total}`,
      podeAceitar: true,
    };
  }
  return { modo: "com_ia", titulo: "Sem sugestões pendentes", podeAceitar: false };
}

// "Aceitar" (TASK-0304, A6): as linhas carregadas no filtro atual que têm sugestão, no máximo 100 por chamada. Entradas
// com sugestão de renda também entram (TASK-0903), até 20 por chamada, porque cada uma mexe em recebimento e renda; as
// outras ficam na lista. As que o filtro esconde e as de páginas não carregadas ficam de fora.
export const LIMITE_DO_ACEITE = 100;
export const LIMITE_DE_ENTRADAS_NO_ACEITE = 20;
export function paraAceitar<
  L extends { kind: string; suggestion: { categoryId?: string | null } | { option?: unknown } | null },
>(linhas: readonly L[], limite = LIMITE_DO_ACEITE): L[] {
  const escolhidas: L[] = [];
  let entradas = 0;
  for (const linha of linhas) {
    if (escolhidas.length >= limite) break;
    const sugestao = linha.suggestion;
    if (sugestao === null) continue;
    if (linha.kind === "entrada") {
      if (!("option" in sugestao) || !sugestao.option || entradas >= LIMITE_DE_ENTRADAS_NO_ACEITE) continue;
      entradas += 1;
      escolhidas.push(linha);
    } else if ("categoryId" in sugestao && sugestao.categoryId) {
      escolhidas.push(linha);
    }
  }
  return escolhidas;
}

// Confirmações da visita (TASK-0304, A4): cada uma conta ela mesma e as iguais que resolveu. Desfazer tira a
// confirmação da lista, e o progresso desconta sozinho.
export function quantosConfirmados(confirmacoes: readonly { iguais: number }[]): number {
  return confirmacoes.reduce((soma, c) => soma + 1 + c.iguais, 0);
}
