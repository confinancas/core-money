import type { ReactNode } from "react";
import type { RouteObject } from "react-router";
import { Abertura } from "./app/Abertura";
import type { Aba, Frame, RotaMeta } from "./app/frame/aba";
import { Moldura } from "./app/Moldura";
import { NotFound } from "./app/NotFound";
import { PlaceholderScreen } from "./app/PlaceholderScreen";
import { Catalogo } from "./dev/Catalog";
import { AceitarConvite } from "./screens/AceitarConvite";
import { AdicionarConjuge } from "./screens/AdicionarConjuge";
import { BancoDetalhe } from "./screens/bancos/BancoDetalhe";
import { ConectarPluggy } from "./screens/bancos/ConectarPluggy";
import { Cadastro } from "./screens/Cadastro";
import { Cartao } from "./screens/Cartao";
import { Cartoes } from "./screens/Cartoes";
import { Compra } from "./screens/Compra";
import { ConfiguracaoInicial } from "./screens/ConfiguracaoInicial";
import { ContaFixaForm } from "./screens/ContaFixaForm";
import { Contas } from "./screens/Contas";
import { EscolherCategoria } from "./screens/categorias/EscolherCategoria";
import { NovaCategoria } from "./screens/categorias/NovaCategoria";
import { BackupERestauracao } from "./screens/configuracoes/BackupERestauracao";
import { CasalEAparelhos } from "./screens/configuracoes/CasalEAparelhos";
import { ChaveDoClaude } from "./screens/configuracoes/ChaveDoClaude";
import { Configuracoes } from "./screens/configuracoes/Configuracoes";
import { GerenciarCategorias } from "./screens/configuracoes/categorias/GerenciarCategorias";
import { DocumentoIA } from "./screens/configuracoes/documento-ia/DocumentoIA";
import { Regras } from "./screens/configuracoes/regras/Regras";
import { TiposGasto } from "./screens/configuracoes/TiposGasto";
import { Pagamentos } from "./screens/contas/Pagamentos";
import { Gastos } from "./screens/Gastos";
import { Inicio } from "./screens/Inicio";
import { Login } from "./screens/Login";
import { NotificacoesPage } from "./screens/notificacoes/NotificacoesPage";
import { PixDoMes } from "./screens/PixDoMes";
import { PixEnviado } from "./screens/PixEnviado";
import { ParaCategorizar } from "./screens/para-categorizar/ParaCategorizar";
import { PixRecebido } from "./screens/pix-recebido/PixRecebido";
import { Recuperar } from "./screens/Recuperar";
import { Relatorio } from "./screens/Relatorio";
import { Renda } from "./screens/renda/Renda";
import { RendaFixa } from "./screens/renda/RendaFixa";
import { Saldo } from "./screens/Saldo";
import { RequireSession } from "./session/RequireSession";

// Telas que um app põe no lugar das provisórias, pelo path da rota da tabela.
export type TelasDoApp = Partial<Record<string, ReactNode>>;

export type RotaDaTabela = RotaMeta & { path: string; element: ReactNode };

const provisoria = <PlaceholderScreen />;

// Tabela de rotas da convenção. Cada épico troca o PlaceholderScreen pela tela de verdade.
export const ROTAS: RotaDaTabela[] = [
  { path: "/", frame: "bare", title: "Abertura", element: <Abertura /> },
  { path: "/entrar", frame: "bare", title: "Entrar", element: <Login /> },
  { path: "/criar-conta", frame: "bare", title: "Criar conta", element: <Cadastro /> },
  { path: "/convite/:token", frame: "bare", title: "Aceitar convite", element: <AceitarConvite /> },
  { path: "/recuperar/:token", frame: "bare", title: "Recuperar acesso", element: <Recuperar /> },
  {
    path: "/configuracao-inicial",
    frame: "bare",
    title: "Configuração inicial",
    element: <ConfiguracaoInicial />,
  },

  { path: "/inicio", frame: "tab", tab: "inicio", title: "Início", element: <Inicio /> },
  { path: "/saldo", frame: "detail", tab: "inicio", title: "Saldo em conta", element: <Saldo /> },
  { path: "/cartoes", frame: "tab", tab: "cartoes", title: "Cartões", element: <Cartoes /> },
  { path: "/contas", frame: "tab", tab: "contas", title: "Contas do mês", element: <Contas /> },
  { path: "/renda", frame: "tab", tab: "renda", title: "Renda", element: <Renda /> },
  {
    path: "/relatorio/:cycleKey?",
    frame: "tab",
    tab: "relatorio",
    title: "Relatório",
    element: <Relatorio />,
  },
  {
    path: "/configuracoes",
    frame: "tab",
    tab: "configuracoes",
    title: "Configurações",
    element: <Configuracoes />,
  },

  {
    path: "/notificacoes",
    frame: "detail",
    tab: "inicio",
    title: "Notificações",
    element: <NotificacoesPage />,
  },
  {
    path: "/para-categorizar",
    frame: "detail",
    tab: "inicio",
    title: "Para categorizar",
    element: <ParaCategorizar />,
  },
  {
    path: "/pix/:transactionId",
    frame: "detail",
    tab: "inicio",
    title: "Pix enviado",
    element: <PixEnviado />,
  },

  { path: "/cartoes/:cardId", frame: "detail", tab: "cartoes", title: "Cartão", element: <Cartao /> },
  { path: "/compras/:transactionId", frame: "detail", tab: "cartoes", title: "Compra", element: <Compra /> },

  {
    path: "/pix-recebido/:transactionId",
    frame: "detail",
    tab: "renda",
    title: "Pix recebido",
    element: <PixRecebido />,
  },
  { path: "/renda/fixa", frame: "detail", tab: "renda", title: "Renda fixa", element: <RendaFixa /> },

  {
    path: "/gastos/:cycleKey?",
    frame: "detail",
    tab: "relatorio",
    title: "Gastos",
    element: <Gastos />,
  },
  {
    path: "/pix-do-mes/:cycleKey?",
    frame: "detail",
    tab: "relatorio",
    title: "Pix do mês",
    element: <PixDoMes />,
  },

  {
    path: "/configuracoes/bancos/:bankItemId",
    frame: "detail",
    tab: "configuracoes",
    title: "Banco conectado",
    element: <BancoDetalhe />,
  },
  {
    path: "/configuracoes/casal",
    frame: "detail",
    tab: "configuracoes",
    title: "Casal e aparelhos",
    element: <CasalEAparelhos />,
  },
  {
    path: "/configuracoes/claude",
    frame: "detail",
    tab: "configuracoes",
    title: "Claude e assistente",
    element: <ChaveDoClaude />,
  },
  {
    path: "/configuracoes/categorias",
    frame: "detail",
    tab: "configuracoes",
    title: "Categorias",
    element: <GerenciarCategorias />,
  },
  {
    path: "/configuracoes/categorias/:categoryId",
    frame: "detail",
    tab: "configuracoes",
    title: "Editar categoria",
    element: <GerenciarCategorias />,
  },
  {
    path: "/configuracoes/regras",
    frame: "detail",
    tab: "configuracoes",
    title: "Regras",
    element: <Regras />,
  },
  {
    path: "/configuracoes/documento-ia",
    frame: "detail",
    tab: "configuracoes",
    title: "Documento de regras da IA",
    element: <DocumentoIA />,
  },
  {
    path: "/configuracoes/dados",
    frame: "detail",
    tab: "configuracoes",
    title: "Backup e restauração",
    element: <BackupERestauracao />,
  },

  {
    path: "/assistente",
    frame: "full",
    tab: "ia",
    title: "Assistente",
    requer: "assistente",
    element: provisoria,
  },

  {
    path: "/categorias/escolher",
    frame: "full",
    tab: "cartoes",
    title: "Escolher categoria",
    element: <EscolherCategoria />,
  },
  {
    path: "/categorias/nova",
    frame: "full",
    tab: "cartoes",
    title: "Nova categoria",
    element: <NovaCategoria />,
  },

  {
    path: "/contas/nova",
    frame: "full",
    tab: "contas",
    title: "Nova conta fixa",
    element: <ContaFixaForm />,
  },
  {
    path: "/contas/pagamentos",
    frame: "full",
    tab: "contas",
    title: "Pagamentos do ciclo",
    element: <Pagamentos />,
  },
  {
    path: "/contas/:fixedBillId",
    frame: "full",
    tab: "contas",
    title: "Conta fixa",
    element: <ContaFixaForm />,
  },

  {
    path: "/configuracoes/tipos-de-gasto",
    frame: "full",
    tab: "configuracoes",
    title: "Tipos de gasto",
    element: <TiposGasto />,
  },
  {
    path: "/configuracoes/casal/adicionar-conjuge",
    frame: "full",
    tab: "configuracoes",
    title: "Adicionar cônjuge",
    element: <AdicionarConjuge />,
  },
  {
    path: "/configuracoes/bancos/conectar",
    frame: "full",
    tab: "configuracoes",
    title: "Conectar Meu Pluggy",
    element: <ConectarPluggy />,
  },

  { path: "*", frame: "detail", title: "Página não encontrada", element: <NotFound /> },

  // Catálogo do design system: só fora do build de produção (__DEV_ROUTES__ vira false nele).
  ...(__DEV_ROUTES__
    ? [
        {
          path: "/dev/catalogo",
          frame: "bare" as Frame,
          title: "Catálogo do design system",
          element: <Catalogo />,
        },
      ]
    : []),
];

// Rotas do roteador: a moldura é o layout de todas. Uma tela do app, quando há, troca a provisória (ou a da tabela).
export function criarRotas(telas: TelasDoApp = {}): RouteObject[] {
  const caminhos = new Set(ROTAS.map((rota) => rota.path));
  for (const caminho of Object.keys(telas)) {
    if (!caminhos.has(caminho)) throw new Error(`Tela para uma rota que não existe: ${caminho}`);
  }

  return [
    {
      element: <Moldura />,
      children: ROTAS.map((rota) => ({
        path: rota.path,
        element: envolveSessao(rota, telas[rota.path] ?? rota.element),
        handle: metaDaRota(rota),
      })),
    },
  ];
}

// As rotas da moldura (tab, detail e full) exigem sessão (TASK-0104). As telas de acesso e a Abertura não.
function envolveSessao(rota: RotaDaTabela, elemento: ReactNode): ReactNode {
  if (rota.frame === "bare") return elemento;
  return <RequireSession>{elemento}</RequireSession>;
}

function metaDaRota(rota: RotaDaTabela): RotaMeta {
  const meta: RotaMeta = { frame: rota.frame, title: rota.title };
  if (rota.tab !== undefined) meta.tab = rota.tab as Aba;
  if (rota.requer !== undefined) meta.requer = rota.requer;
  return meta;
}
