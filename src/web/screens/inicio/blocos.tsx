import type { ReactNode } from "react";
import { Link } from "react-router";
import { StackedBar } from "../../components/charts/StackedBar";
import { IconeAlerta, IconeSetaDireita } from "../../components/icons";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { GlassBubble } from "../../components/ui/glass-bubble";
import { Money } from "../../components/ui/money";
import { MoneyText } from "../../components/ui/money-text";
import { StatusPill } from "../../components/ui/status-pill";
import type { ModeloDoInicio } from "./view-model";

// Os blocos do Início (TASK-0401): cada um só desenha o que o modelo (view-model.ts) já decidiu.

const COR_DO_VAZIO = "#E5484D";

const Titulo = ({ children }: { children: ReactNode }) => (
  <h2 className="text-[16px] font-extrabold text-ink">{children}</h2>
);

// Bloco 3: ritmo contra o mesmo dia do ciclo anterior.
export function PaceBalloon({ ritmo }: { ritmo: ModeloDoInicio["ritmo"] }) {
  return (
    <GlassBubble className="flex items-center gap-3">
      {ritmo.pilula && (
        <span
          className="shrink-0 rounded-full bg-white px-3 py-1 text-[14px] font-extrabold"
          style={{ color: ritmo.pilula.cor }}
        >
          {ritmo.pilula.texto}
        </span>
      )}
      <p className="min-w-0 text-[12px] font-semibold text-white/90">
        <MoneyText texto={ritmo.texto} />
      </p>
    </GlassBubble>
  );
}

// Bloco 4: meta por dia e quanto ainda dá para gastar hoje.
export function TargetTiles({ metas }: { metas: ModeloDoInicio["metas"] }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <GlassBubble>
        <p className="text-[12px] font-bold text-white/82">Meta por dia</p>
        <p className="text-[20px] font-extrabold">
          <MoneyText texto={metas.meta} />
        </p>
        {metas.calculadaEm && <p className="text-[11px] text-white/75">{metas.calculadaEm}</p>}
      </GlassBubble>
      <GlassBubble>
        <p className="text-[12px] font-bold text-white/82">Pode gastar hoje</p>
        <p
          className={
            metas.emFalta
              ? "inline-block rounded-full px-2 text-[20px] font-extrabold"
              : "text-[20px] font-extrabold"
          }
          style={metas.emFalta ? { color: COR_DO_VAZIO, background: "#FFF0F1" } : undefined}
        >
          <MoneyText texto={metas.podeGastar} />
        </p>
        {metas.diferenca && (
          <p className="mt-1 flex items-center gap-1.5 text-[11px] text-white/75">
            <span
              className="rounded-full bg-white px-2 py-0.5 text-[12px] font-extrabold"
              style={{ color: metas.diferenca.cor }}
            >
              <MoneyText texto={metas.diferenca.texto} />
            </span>
            vs. meta
          </p>
        )}
      </GlassBubble>
    </div>
  );
}

// Bloco 4a: no negativo.
export function NegativeCard({ texto }: { texto: string }) {
  return (
    <Card className="flex items-start gap-3" style={{ background: "#FFF0F1" }}>
      <span className="mt-0.5 shrink-0" style={{ color: COR_DO_VAZIO }}>
        <IconeAlerta size={22} />
      </span>
      <div>
        <p className="text-[15px] font-extrabold" style={{ color: COR_DO_VAZIO }}>
          Vocês já estão no negativo
        </p>
        <p className="text-[13px] text-ink-2">
          <MoneyText texto={texto} />
        </p>
      </div>
    </Card>
  );
}

// Bloco 5: para categorizar.
export function QueueCard({ fila }: { fila: NonNullable<ModeloDoInicio["fila"]> }) {
  return (
    <Card>
      <div className="flex items-center gap-2">
        <span className="text-warn">
          <IconeAlerta size={20} />
        </span>
        <Titulo>Para categorizar</Titulo>
        <StatusPill tone="aviso" className="ml-auto">
          {fila.total}
        </StatusPill>
      </div>
      {fila.pix && <p className="mt-2 text-[13px] text-ink-2">{fila.pix}</p>}
      <ul className="mt-1">
        {fila.linhas.map((l) => (
          <li key={l.id} className="border-b border-divider last:border-b-0">
            <Link to={l.caminho} className="flex min-h-11 items-center gap-3 py-2.5 text-ink no-underline">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-bold">{l.titulo}</span>
                <span className="text-[12px] text-ink-2">{l.detalhe}</span>
              </span>
              <span className="text-[14px] font-extrabold">
                <MoneyText texto={l.valor} />
              </span>
              <IconeSetaDireita size={16} />
            </Link>
          </li>
        ))}
      </ul>
      <Link to="/para-categorizar" className="mt-2 inline-block text-[14px] font-extrabold text-primary">
        {fila.link}
      </Link>
    </Card>
  );
}

// Bloco 6: limite de gasto do ciclo.
export function LimitCard({ limite }: { limite: ModeloDoInicio["limite"] }) {
  return (
    <Card>
      <Link to="/configuracoes/tipos-de-gasto" className="block text-ink no-underline">
        <div className="flex items-center justify-between gap-2">
          <Titulo>Limite de gasto do ciclo</Titulo>
          {limite.valor && (
            <span className="text-[18px] font-extrabold">
              <MoneyText texto={limite.valor} />
            </span>
          )}
        </div>
        <div className="my-3">
          <StackedBar segments={limite.segmentos} />
        </div>
        <p className="text-[12px] text-ink-2">{limite.texto}</p>
      </Link>
    </Card>
  );
}

// Bloco 7: fechamentos no ciclo.
export function ClosingsCard({ f }: { f: NonNullable<ModeloDoInicio["fechamentos"]> }) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <Titulo>Fechamentos no ciclo</Titulo>
        <span className="text-[12px] font-bold text-ink-2">{f.restantes}</span>
      </div>
      <div className="relative mx-2 mt-6 mb-8 h-1.5 rounded-full bg-divider">
        {f.pontos.map((p) => (
          <span
            key={p.cardId + p.data}
            data-fechou={p.fechou ? "sim" : "nao"}
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{ left: `${p.pos * 100}%`, background: p.fechou ? "#0E9A63" : "#8ED4B2" }}
          />
        ))}
        <span
          className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-ink"
          style={{ left: `${f.hoje.pos * 100}%` }}
        />
        <span
          className="absolute top-4 -translate-x-1/2 text-[11px] font-bold whitespace-nowrap text-ink-2"
          style={{ left: `${Math.min(Math.max(f.hoje.pos * 100, 15), 80)}%` }}
        >
          {f.hoje.rotulo}
        </span>
        <span className="absolute top-4 right-0 text-[11px] font-bold text-ink-2">{f.fim}</span>
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] text-ink">
        {f.pontos.map((p) => (
          <li key={`${p.cardId}-${p.data}`}>
            {p.label} <span className="font-extrabold">{p.data}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// Bloco 7a: próximo ciclo.
export function NextCycleCard({ p }: { p: NonNullable<ModeloDoInicio["proximoCiclo"]> }) {
  return (
    <Card>
      <Link to="/cartoes" className="block text-ink no-underline">
        <Titulo>Próximo ciclo</Titulo>
        <p className="mt-1 text-[14px] font-bold">
          Já tem <MoneyText texto={p.valor} /> nas faturas
        </p>
        <p className="text-[12px] text-ink-2">{p.texto}</p>
      </Link>
    </Card>
  );
}

// Bloco 8: falta depositar e o salário que entrou na conta do limite.
export function DepositIncomeTiles({ deposito, renda }: Pick<ModeloDoInicio, "deposito" | "renda">) {
  const estilo =
    deposito.tipo === "falta"
      ? { background: "#FFF0F1", color: COR_DO_VAZIO }
      : { background: "#E7F7EF", color: "#17804F" };
  return (
    <div className="grid grid-cols-2 gap-3">
      <Link to="/contas" className="rounded-card p-4 no-underline" style={estilo}>
        <p className="text-[12px] font-bold">{deposito.titulo}</p>
        {deposito.valor && (
          <p className="text-[20px] font-extrabold">
            <MoneyText texto={deposito.valor} />
          </p>
        )}
      </Link>
      <Link to="/renda" className="rounded-card bg-card p-4 text-ink no-underline shadow-card">
        <p className="text-[12px] font-bold text-ink-2">{renda.titulo}</p>
        <p className="text-[20px] font-extrabold">{renda.valor ? <MoneyText texto={renda.valor} /> : "—"}</p>
      </Link>
    </div>
  );
}

// Bloco 8a (TASK-0225): saldo das contas correntes, o guardado e o asterisco do cheque especial. Abre Saldo em conta.
export function SaldoCard({ saldo }: { saldo: NonNullable<ModeloDoInicio["saldo"]> }) {
  const { nota } = saldo;
  return (
    <Link
      to="/saldo"
      className="flex flex-col gap-1 rounded-card bg-card px-[22px] py-5 text-ink no-underline shadow-card"
    >
      <span className="flex items-center justify-between gap-2">
        <Titulo>Saldo em conta</Titulo>
        <IconeSetaDireita size={18} className="text-ink-2" />
      </span>
      <span
        className="text-[26px] font-extrabold"
        style={saldo.cents < 0 ? { color: COR_DO_VAZIO } : undefined}
      >
        <Money cents={saldo.cents} />
      </span>
      {saldo.chequeCents > 0 && (
        <span className="text-[12px] font-bold" style={{ color: COR_DO_VAZIO }}>
          Com <Money cents={saldo.chequeCents} /> no cheque especial
        </span>
      )}
      {saldo.guardadoCents > 0 && (
        <span className="text-[12px] text-ink-2">
          + <Money cents={saldo.guardadoCents} /> guardado em poupança e caixinhas
        </span>
      )}
      {nota && (
        <span className="mt-1 rounded-[12px] bg-primary-soft px-3 py-2 text-[12px] font-bold text-[#17804F]">
          ✱ {nota.sai ? "Dá para sair do cheque especial" : "Dá para diminuir o cheque especial"}
          {!nota.sai && (
            <>
              {" em "}
              <Money cents={nota.cents} />
            </>
          )}
          {nota.unica ? (
            <>
              : {nota.unica.de} → {nota.unica.para}
              {nota.sai && (
                <>
                  , <Money cents={nota.cents} />
                </>
              )}
              .
            </>
          ) : (
            ` com ${nota.quantas} transferências entre as contas.`
          )}
        </span>
      )}
    </Link>
  );
}

// Bloco 9: insight do dia.
export function InsightCard({ texto, alerta = false }: { texto: string; alerta?: boolean }) {
  return (
    <Card variant="insight">
      <div className="flex items-center gap-2">
        <p className="text-[12px] font-extrabold uppercase" style={{ color: "#7EE0AF" }}>
          Insight do dia
        </p>
        {alerta && (
          <span
            className="rounded-full px-2 py-0.5 text-[11px] font-extrabold"
            style={{ background: "#FFF5E4", color: "#C27400" }}
          >
            Ritmo em alta
          </span>
        )}
      </div>
      <p className="mt-1 text-[15px] leading-relaxed">
        <MoneyText texto={texto} />
      </p>
    </Card>
  );
}

// Bloco 10: por categoria.
export function CategoriesCard({ categorias }: { categorias: ModeloDoInicio["categorias"] }) {
  return (
    <Card>
      <div className="flex items-center justify-between">
        <Titulo>Por categoria</Titulo>
        <Link to="/relatorio" className="text-[13px] font-extrabold text-primary">
          Ver tudo
        </Link>
      </div>
      <ul className="mt-3 flex flex-col gap-3">
        {categorias.map((c) => (
          <li key={c.id ?? "sem-categoria"}>
            <div className="flex justify-between text-[14px] font-bold text-ink">
              <span>{c.nome}</span>
              <MoneyText texto={c.valor} />
            </div>
            <div className="mt-1 h-2 rounded-full bg-divider">
              <div
                className="h-2 rounded-full"
                style={{ width: `${c.largura}%`, background: c.maior ? "#0E9A63" : "#8ED4B2" }}
              />
            </div>
            {c.filhas.map((f) => (
              <div key={f.id} className="mt-1 ml-4 flex justify-between text-[12px] text-ink-2">
                <span>{f.nome}</span>
                <MoneyText texto={f.texto} />
              </div>
            ))}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// Bloco 11: atualização e botão Recarregar (só relê os dados do app).
export function SyncFooter({
  a,
  carregando,
  aoRecarregar,
}: {
  a: ModeloDoInicio["atualizacao"];
  carregando: boolean;
  aoRecarregar: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <p className="text-[12px] text-ink-2">{a.texto}</p>
      {a.bancos && <p className="text-[12px] text-ink-2">{a.bancos}</p>}
      {a.falhas.map((f) => (
        <Link
          key={f.id}
          to={`/configuracoes/bancos/${f.id}`}
          className="text-[12px] font-extrabold text-warn"
        >
          {f.texto}
        </Link>
      ))}
      <Button variant="secondary" loading={carregando} onClick={aoRecarregar}>
        Recarregar
      </Button>
    </div>
  );
}

// Sem bancos: só o topo e este cartão.
export function NoBanksCard({ aoConectar }: { aoConectar: () => void }) {
  return (
    <Card className="flex flex-col items-center gap-3 text-center">
      <Titulo>Nenhum banco conectado</Titulo>
      <p className="text-[14px] text-ink-2">
        Conecte a conta Meu Pluggy de vocês para ver o gasto do ciclo, os cartões e as contas.
      </p>
      <Button onClick={aoConectar}>Conectar banco</Button>
    </Card>
  );
}
