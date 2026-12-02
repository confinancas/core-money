import { Link } from "react-router";
import { IconeSetaDireita } from "../../components/icons";
import { COR_AVISO, textoParaRevisar } from "./view-model";

// Bloco 8: transações do ciclo que ainda estão na fila de categorizar. Zero some.
export function ReviewLink({ n }: { n: number }) {
  if (n === 0) return null;
  return (
    <Link
      to="/para-categorizar"
      className="flex min-h-12 items-center gap-2 rounded-card px-[22px] py-3 text-[14px] font-extrabold no-underline"
      style={{ color: COR_AVISO, backgroundColor: "#FFF5E4" }}
    >
      <span className="flex-1">{textoParaRevisar(n)}</span>
      <IconeSetaDireita size={18} />
    </Link>
  );
}
