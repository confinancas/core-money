import type { BrandConfig } from "../shared/brand/types";
import type { Db } from "./db/client";
import type { Meter } from "./db/metered-d1";
import type { SessionIdentity } from "./household/context";
import type { SyncMessage } from "./sync/plan";

// MASTER_KEY: base64 de 32 bytes, o secret do Worker que cifra as chaves no banco (ADR-004).
// ANTHROPIC_BASE_URL: só o E2E aponta para o stub local; em produção fica o endereço oficial.
// PLUGGY_BASE_URL: só o E2E e os testes apontam para o servidor local; em produção fica o endereço oficial.
// SETUP_SEM_CACHE: "1" nas instâncias de teste que voltam à configuração do zero (E2E de 8790 e o Worker de medição):
// o portão não guarda "pronto" no módulo, então o D1 pode voltar a cadastro no mesmo processo (TASK-0103).
// SYNC_QUEUE: a fila da importação (TASK-0204). DEV_ROUTES: "1" só na medição de CPU, nunca em produção.
export type Env = {
  DB: D1Database;
  MASTER_KEY: string;
  ANTHROPIC_BASE_URL?: string;
  PLUGGY_BASE_URL?: string;
  SETUP_SEM_CACHE?: string;
  SYNC_QUEUE?: Queue<SyncMessage>;
  DEV_ROUTES?: string;
  // Push (TASK-0704): gravados pelo instalador. Faltando algum, o push some sem erro.
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};

// A sessão real (TASK-0104) traz o hash do token e a passkey desta sessão; os resolvedores dos testes podem não trazer.
export type AppEnv = {
  Bindings: Env;
  Variables: {
    db: Db;
    meter: Meter;
    marca: BrandConfig;
    versao: string;
    session?: SessionIdentity & { tokenHash?: string; passkeyId?: string };
  };
};
