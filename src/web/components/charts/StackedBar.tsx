// Barra empilhada (TASK-0401; reaproveitada pela TASK-1001): larguras proporcionais ao valor, segmento 0 some.
export type SegmentoDaBarra = { key: string; value: number; color: string };

export function StackedBar({
  segments,
  gap = 3,
  ariaLabel,
}: {
  segments: SegmentoDaBarra[];
  gap?: number;
  ariaLabel?: string;
}) {
  const visiveis = segments.filter((s) => s.value > 0);
  return (
    <div
      role="img"
      aria-label={ariaLabel ?? "Proporção por tipo de gasto"}
      className="flex h-2 w-full overflow-hidden rounded-[4px]"
      style={{ gap }}
    >
      {visiveis.map((s) => (
        <span
          key={s.key}
          data-segment={s.key}
          className="h-full rounded-[4px]"
          style={{ flexGrow: s.value, flexBasis: 0, backgroundColor: s.color }}
        />
      ))}
    </div>
  );
}
