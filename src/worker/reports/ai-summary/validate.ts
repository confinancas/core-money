// Validação do texto da IA (TASK-1002): todo dinheiro, percentual e "pontos" do texto precisa estar nos números do código.
const DINHEIRO = /\d{1,3}(?:\.\d{3})*,\d{2}/g;
const PERCENTUAL = /\d+(?:,\d+)?%/g;
const PONTOS = /(\d+(?:,\d+)?) pontos?/g;

export type NumerosExtraidos = { dinheiro: string[]; percentuais: string[]; pontos: string[] };

export function extractNumbers(text: string): NumerosExtraidos {
  return {
    dinheiro: text.match(DINHEIRO) ?? [],
    percentuais: text.match(PERCENTUAL) ?? [],
    pontos: [...text.matchAll(PONTOS)].map((m) => m[1] as string),
  };
}

// Todas as strings (em qualquer nível) do objeto de números.
function textos(valor: unknown, saida: string[] = []): string[] {
  if (typeof valor === "string") saida.push(valor);
  else if (Array.isArray(valor)) for (const v of valor) textos(v, saida);
  else if (valor !== null && typeof valor === "object")
    for (const v of Object.values(valor)) textos(v, saida);
  return saida;
}

// true quando nenhum número do texto está fora de `numbers`. Pontos comparam só o número ("6 pontos" ~ "6 ponto").
export function validateNumbers(text: string, numbers: unknown): boolean {
  const todos = textos(numbers);
  const dinheiroOk = new Set(todos.flatMap((t) => t.match(DINHEIRO) ?? []));
  const pctOk = new Set(todos.flatMap((t) => t.match(PERCENTUAL) ?? []));
  const pontosOk = new Set(todos.flatMap((t) => [...t.matchAll(PONTOS)].map((m) => m[1] as string)));
  const achados = extractNumbers(text);
  return (
    achados.dinheiro.every((v) => dinheiroOk.has(v)) &&
    achados.percentuais.every((v) => pctOk.has(v)) &&
    achados.pontos.every((v) => pontosOk.has(v))
  );
}
