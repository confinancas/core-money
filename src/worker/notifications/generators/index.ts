import { avisoIa } from "./aviso-ia";
import { balanco } from "./balanco";
import { consentimento } from "./consentimento";
import { faturaPaga } from "./fatura-paga";
import { metaDia } from "./meta-dia";
import { negativo } from "./negativo";
import { pendencias } from "./pendencias";
import { pixRecebido } from "./pix-recebido";
import { rendaDolar } from "./renda-dolar";
import type { Generator } from "./types";
import { vencimento } from "./vencimento";

export const GERADORES: readonly Generator[] = [
  pendencias,
  metaDia,
  vencimento,
  pixRecebido,
  balanco,
  faturaPaga,
  consentimento,
  rendaDolar,
  avisoIa,
  negativo,
];
