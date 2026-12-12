// biome-ignore-all lint/a11y/useSemanticElements: o desenho pede cartões com role radio (spec), não o radio nativo
import { cn } from "@/lib/utils";

type Props = {
  selected: boolean;
  label: string;
  // Ponto de cor em cima do texto, os dois centralizados. Com ponto, a opção fica com 60 px de altura e, selecionada, a
  // borda pega a cor.
  dotColor?: string;
  onSelect: () => void;
  className?: string;
};

// Opção em forma de cartão, como as de um grupo de rádio.
export function ChoiceTile({ selected, label, dotColor, onSelect, className }: Props) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      style={selected && dotColor ? { borderColor: dotColor } : undefined}
      className={cn(
        "flex w-full items-center rounded-tile border-[1.5px] bg-card text-[13px] font-semibold text-ink transition-colors",
        dotColor
          ? "min-h-[60px] flex-col justify-center gap-1.5 px-2 py-2.5 text-center"
          : "min-h-[52px] gap-2.5 px-3.5 text-left",
        selected ? "border-primary bg-primary-soft" : "border-tile-border",
        className,
      )}
    >
      {dotColor && (
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
        />
      )}
      <span>{label}</span>
    </button>
  );
}
