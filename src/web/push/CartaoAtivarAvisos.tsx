import { useEffect, useState } from "react";
import { brand } from "../../shared/brand";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import {
  ativar,
  type ConfigDoPush,
  desligadoNesteAparelho,
  estadoDoPush,
  lerConfigDoPush,
} from "./inscricao";

const CHAVE_DISPENSA = "mm.push.cartaoDispensado";
const TRINTA_DIAS_MS = 30 * 24 * 60 * 60 * 1000;

function dispensado(): boolean {
  try {
    const desde = Number(localStorage.getItem(CHAVE_DISPENSA));
    return Number.isFinite(desde) && desde > 0 && Date.now() - desde < TRINTA_DIAS_MS;
  } catch {
    return false;
  }
}

type Modo = "oculto" | "ativar" | "instale" | "bloqueado";

// Bloco 5a do Início (TASK-0704): oferece os avisos fora do app. Só consulta o servidor quando o navegador tem suporte,
// o cartão não foi dispensado, não há inscrição e a permissão não foi negada: o Início não ganha requisição à toa.
export function CartaoAtivarAvisos() {
  const [modo, setModo] = useState<Modo>("oculto");
  const [ocupado, setOcupado] = useState(false);
  const [config, setConfig] = useState<ConfigDoPush | null>(null);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      if (dispensado() || desligadoNesteAparelho()) return;
      const estado = await estadoDoPush();
      if (!vivo) return;
      if (estado === "instale") return setModo("instale");
      if (estado !== "inativo") return;
      try {
        const config = await lerConfigDoPush();
        if (vivo && config.enabled) {
          setConfig(config);
          setModo("ativar");
        }
      } catch {
        // Sem resposta, sem cartão.
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  if (modo === "oculto") return null;

  const agoraNao = () => {
    try {
      localStorage.setItem(CHAVE_DISPENSA, String(Date.now()));
    } catch {
      // Sem armazenamento: o cartão volta na próxima abertura.
    }
    setModo("oculto");
  };

  async function aoAtivar() {
    setOcupado(true);
    try {
      const estado = await ativar(config ?? { enabled: false });
      setModo(estado === "negado" ? "bloqueado" : "oculto");
    } catch {
      setModo("oculto");
    } finally {
      setOcupado(false);
    }
  }

  const texto =
    modo === "instale"
      ? `No iPhone, adicione o ${brand.name} à Tela de Início para receber avisos.`
      : modo === "bloqueado"
        ? "As notificações estão bloqueadas neste aparelho. Libere nas configurações do navegador."
        : "As notificações aparecem também fora do app, mesmo com ele fechado.";

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-[15px] font-extrabold text-ink">Receber avisos neste aparelho</h2>
      <p className="text-[13px] text-ink-2">{texto}</p>
      <div className="flex gap-2">
        {modo === "ativar" && (
          <Button onClick={() => void aoAtivar()} disabled={ocupado}>
            Ativar
          </Button>
        )}
        <Button variant="secondary" onClick={agoraNao}>
          Agora não
        </Button>
      </div>
    </Card>
  );
}
