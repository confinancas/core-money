import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { SettingsRow } from "../components/settings/SettingsRow";
import {
  ativar,
  type ConfigDoPush,
  desativar,
  type EstadoDoPush,
  estadoDoPush,
  lerConfigDoPush,
} from "./inscricao";

const SUBTITULO: Record<EstadoDoPush, string> = {
  ativo: "Ligado",
  inativo: "Desligado",
  negado: "Bloqueado no navegador",
  instale: "Instale o app na Tela de Início",
  sem_suporte: "Este navegador não recebe avisos",
};

// Linha "Avisos neste aparelho" em Configurações › Notificações (TASK-0704). O switch só liga e desliga neste aparelho.
export function LinhaAvisosNesteAparelho() {
  const [estado, setEstado] = useState<EstadoDoPush | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [config, setConfig] = useState<ConfigDoPush>({ enabled: false });

  const ler = useCallback(async () => {
    const atual = await estadoDoPush();
    if (atual !== "inativo" && atual !== "ativo") return setEstado(atual);
    // Push desligado no servidor (sem VAPID): o navegador não recebe aviso nenhum.
    try {
      const lida = await lerConfigDoPush();
      setConfig(lida);
      setEstado(lida.enabled ? atual : "sem_suporte");
    } catch {
      setEstado("sem_suporte");
    }
  }, []);

  useEffect(() => {
    void ler();
  }, [ler]);

  if (estado === null) return null;

  async function alternar(ligado: boolean) {
    setOcupado(true);
    try {
      if (ligado) setEstado(await ativar(config));
      else {
        await desativar();
        setEstado("inativo");
      }
    } catch {
      await ler();
    } finally {
      setOcupado(false);
    }
  }

  const livre = estado === "ativo" || estado === "inativo";
  return (
    <SettingsRow
      titulo="Avisos neste aparelho"
      subtitulo={SUBTITULO[estado]}
      valor={
        <Switch
          checked={estado === "ativo"}
          onCheckedChange={(ligado) => void alternar(ligado)}
          label="Avisos neste aparelho"
          disabled={!livre || ocupado}
        />
      }
    />
  );
}
