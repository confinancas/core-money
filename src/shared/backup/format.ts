// Formato do arquivo de backup (TASK-0108): SQL válido para o SQLite, com cabeçalho em comentários.
// O analisador é estrito: só aceita a gramática abaixo; qualquer outra coisa não é um backup.

export type BackupValue = string | number | null;
export type BackupTable = { name: string; columns: string[]; rows: BackupValue[][] };

export type BackupHeader = {
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  householdId: string;
  memberIds: string[];
};

export type ParsedBackup = BackupHeader & { totalRows: number; tables: BackupTable[] };

export const MENSAGEM_NAO_E_BACKUP = "Este arquivo não é um backup do Matrimoney.";

export class BackupFormatError extends Error {
  constructor() {
    super(MENSAGEM_NAO_E_BACKUP);
    this.name = "BackupFormatError";
  }
}

async function sha256Hex(texto: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// SHA-256 do JSON [[tabela, colunas, linhas], ...] na ordem do arquivo. Tabela sem linha não tem INSERT e,
// portanto, não tem colunas no arquivo: entra com [].
export function backupChecksum(tables: readonly BackupTable[]): Promise<string> {
  return sha256Hex(JSON.stringify(tables.map((t) => [t.name, t.rows.length > 0 ? t.columns : [], t.rows])));
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NUMERO = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

function literal(valor: BackupValue): string {
  if (valor === null) return "NULL";
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) throw new BackupFormatError();
    return String(valor);
  }
  return `'${valor.replaceAll("'", "''")}'`;
}

export async function buildBackupSql(entrada: BackupHeader & { tables: BackupTable[] }): Promise<string> {
  const { tables } = entrada;
  for (const t of tables) {
    if (!IDENT.test(t.name) || !t.columns.every((c) => IDENT.test(c))) throw new BackupFormatError();
  }
  const total = tables.reduce((soma, t) => soma + t.rows.length, 0);
  const linhas = [
    "-- matrimoney-backup v1",
    `-- app ${entrada.appVersion}`,
    `-- schema ${entrada.schemaVersion}`,
    `-- created ${entrada.createdAt}`,
    `-- household ${entrada.householdId}`,
    `-- members ${entrada.memberIds.join(",")}`,
    `-- rows ${total} sha256 ${await backupChecksum(tables)}`,
    ...tables.map((t) => `-- table ${t.name} ${t.rows.length}`),
  ];
  for (const t of tables) {
    const colunas = t.columns.map((c) => `"${c}"`).join(", ");
    for (const linha of t.rows) {
      if (linha.length !== t.columns.length) throw new BackupFormatError();
      linhas.push(`INSERT INTO "${t.name}" (${colunas}) VALUES (${linha.map(literal).join(", ")});`);
    }
  }
  return `${linhas.join("\n")}\n`;
}

type Cabecalho = {
  header: BackupHeader;
  total: number;
  sha: string;
  declaradas: [string, number][];
  fim: number;
};

// Cabeçalho: sete linhas fixas, nesta ordem, e uma "table" por tabela. Devolve onde o SQL começa.
function lerCabecalho(texto: string): Cabecalho {
  let pos = 0;
  const campo = (prefixo: string): string => {
    const fim = texto.indexOf("\n", pos);
    if (fim === -1) throw new BackupFormatError();
    const linha = texto.slice(pos, fim);
    pos = fim + 1;
    if (!linha.startsWith(prefixo)) throw new BackupFormatError();
    return linha.slice(prefixo.length);
  };

  campo("-- matrimoney-backup v1");
  const appVersion = campo("-- app ");
  const schema = campo("-- schema ");
  const createdAt = campo("-- created ");
  const householdId = campo("-- household ");
  const membros = campo("-- members ");
  const linhaRows = campo("-- rows ").split(" ");
  const [total, palavra, sha] = linhaRows;
  if (
    !/^\d+$/.test(schema) ||
    linhaRows.length !== 3 ||
    palavra !== "sha256" ||
    !/^\d+$/.test(total ?? "") ||
    !/^[0-9a-f]{64}$/.test(sha ?? "")
  ) {
    throw new BackupFormatError();
  }
  const declaradas: [string, number][] = [];
  while (texto.startsWith("-- table ", pos)) {
    const [nome, quantidade, resto] = campo("-- table ").split(" ");
    if (resto !== undefined || !IDENT.test(nome ?? "") || !/^\d+$/.test(quantidade ?? "")) {
      throw new BackupFormatError();
    }
    declaradas.push([nome as string, Number(quantidade)]);
  }
  return {
    header: {
      appVersion,
      schemaVersion: Number(schema),
      createdAt,
      householdId,
      memberIds: membros === "" ? [] : membros.split(","),
    },
    total: Number(total),
    sha: sha as string,
    declaradas,
    fim: pos,
  };
}

// Caractere a caractere: INSERT INTO "<ident>" (<idents>) VALUES (<valores>); e nada mais. Confere as contagens
// do cabeçalho e a soma de verificação antes de devolver.
export async function parseBackupSql(texto: string): Promise<ParsedBackup> {
  const { header, total, sha, declaradas, fim } = lerCabecalho(texto);
  const tables: BackupTable[] = declaradas.map(([name]) => ({ name, columns: [], rows: [] }));
  let pos = fim;
  let atual = 0;
  let vistas = 0;

  const falha = (): never => {
    throw new BackupFormatError();
  };
  const espera = (trecho: string): void => {
    if (!texto.startsWith(trecho, pos)) falha();
    pos += trecho.length;
  };
  const ident = (): string => {
    const inicio = pos;
    while (pos < texto.length && /[A-Za-z0-9_]/.test(texto[pos] as string)) pos++;
    const nome = texto.slice(inicio, pos);
    return IDENT.test(nome) ? nome : falha();
  };
  const valor = (): BackupValue => {
    if (texto.startsWith("NULL", pos)) {
      pos += 4;
      return null;
    }
    if (texto[pos] === "'") {
      pos++;
      let saida = "";
      for (;;) {
        const aspas = texto.indexOf("'", pos);
        if (aspas === -1) return falha();
        saida += texto.slice(pos, aspas);
        if (texto[aspas + 1] === "'") {
          saida += "'";
          pos = aspas + 2;
        } else {
          pos = aspas + 1;
          return saida;
        }
      }
    }
    const inicio = pos;
    while (pos < texto.length && /[0-9eE+\-.]/.test(texto[pos] as string)) pos++;
    const numero = texto.slice(inicio, pos);
    if (!NUMERO.test(numero) || !Number.isFinite(Number(numero))) return falha();
    return Number(numero);
  };

  while (pos < texto.length) {
    espera('INSERT INTO "');
    const nome = ident();
    espera('" (');
    const colunas: string[] = [];
    for (;;) {
      espera('"');
      colunas.push(ident());
      espera('"');
      if (texto.startsWith(", ", pos)) pos += 2;
      else break;
    }
    espera(") VALUES (");
    const linha: BackupValue[] = [];
    for (;;) {
      linha.push(valor());
      if (texto.startsWith(", ", pos)) pos += 2;
      else break;
    }
    espera(");");
    if (pos < texto.length) espera("\n");

    // As linhas vêm agrupadas por tabela, na ordem do cabeçalho.
    while (atual < tables.length && (tables[atual] as BackupTable).name !== nome) atual++;
    const tabela = tables[atual];
    if (!tabela || linha.length !== colunas.length) return falha();
    if (tabela.rows.length === 0) tabela.columns = colunas;
    else if (tabela.columns.join(",") !== colunas.join(",")) falha();
    tabela.rows.push(linha);
    vistas++;
  }

  tables.forEach((t, i) => {
    if (t.rows.length !== (declaradas[i] as [string, number])[1]) falha();
  });
  if (vistas !== total) falha();
  if ((await backupChecksum(tables)) !== sha) falha();
  return { ...header, totalRows: total, tables };
}
