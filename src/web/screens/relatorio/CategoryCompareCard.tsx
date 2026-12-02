import type { RelatorioDoCiclo } from "../../../shared/api/reports";
import { Card } from "../../components/ui/card";
import { Money } from "../../components/ui/money";
import { larguraEmPct, rotuloDaFilha, variacaoContraOAnterior } from "./view-model";

const COR_ATUAL = "#0E9A63";
const COR_ANTERIOR = "#C6D0CB";
const COR_MEDIA = "#5C6B64";

function Barras({
  atual,
  anterior,
  media,
  maximo,
  temAnterior,
}: {
  atual: number;
  anterior: number;
  media: number;
  maximo: number;
  temAnterior: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div
        data-barra="atual"
        className="h-1 rounded-full"
        style={{ width: `${larguraEmPct(atual, maximo)}%`, backgroundColor: COR_ATUAL }}
      />
      {temAnterior && (
        <div
          data-barra="anterior"
          className="h-1 rounded-full"
          style={{ width: `${larguraEmPct(anterior, maximo)}%`, backgroundColor: COR_ANTERIOR }}
        />
      )}
      <div
        data-barra="media"
        className="h-0.5"
        style={{
          width: `${larguraEmPct(media, maximo)}%`,
          backgroundImage: `repeating-linear-gradient(90deg, ${COR_MEDIA} 0 4px, transparent 4px 7px)`,
        }}
      />
    </div>
  );
}

// Bloco 6: cada categoria contra o mês anterior e a média do ano, na mesma escala.
export function CategoryCompareCard({
  categorias,
  mes,
  mesAnterior,
  ano,
}: {
  categorias: RelatorioDoCiclo["categories"];
  mes: string;
  mesAnterior: string | null;
  ano: number;
}) {
  const temAnterior = mesAnterior !== null;
  const maximo = Math.max(
    0,
    ...categorias.flatMap((c) => [c.currentCents, temAnterior ? c.previousCents : 0, c.yearAvgCents]),
  );
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-[16px] font-extrabold text-ink">Comparativo por categoria</h2>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
        <li className="flex items-center gap-1.5">
          <span className="h-1 w-4 rounded-full" style={{ backgroundColor: COR_ATUAL }} />
          {mes}
        </li>
        {temAnterior && (
          <li className="flex items-center gap-1.5">
            <span className="h-1 w-4 rounded-full" style={{ backgroundColor: COR_ANTERIOR }} />
            {mesAnterior}
          </li>
        )}
        <li className="flex items-center gap-1.5">
          <span
            className="h-0.5 w-4"
            style={{
              backgroundImage: `repeating-linear-gradient(90deg, ${COR_MEDIA} 0 4px, transparent 4px 7px)`,
            }}
          />
          Média {ano}
        </li>
      </ul>
      <ul className="flex flex-col gap-4">
        {categorias.map((c) => (
          <li key={c.id} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-[14px] font-bold text-ink">
              <span>{c.name}</span>
              <Money cents={c.currentCents} />
            </div>
            <Barras
              atual={c.currentCents}
              anterior={c.previousCents}
              media={c.yearAvgCents}
              maximo={maximo}
              temAnterior={temAnterior}
            />
            {c.children.map((f) => {
              const variacao = temAnterior ? variacaoContraOAnterior(f.currentCents, f.previousCents) : null;
              return (
                <div key={f.id} className="flex items-center gap-2 pl-3 text-[12px] text-ink-2">
                  <span className="flex-1">{rotuloDaFilha(f.name, f.shareOfParentPct, c.name)}</span>
                  <Money cents={f.currentCents} className="font-bold text-ink" />
                  {variacao && (
                    <span className="font-bold" style={{ color: variacao.cor }}>
                      {variacao.texto}
                    </span>
                  )}
                </div>
              );
            })}
          </li>
        ))}
      </ul>
    </Card>
  );
}
