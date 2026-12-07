export type ChangeKind = 'feature' | 'improvement' | 'fix';

export interface ChangelogItem {
  kind: ChangeKind;
  title: string;
  description: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  headline: string;
  items: ChangelogItem[];
}

export const WHATS_NEW_STORAGE_KEY = 'ibforge_last_seen_version_v1';

export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: '1.3.0',
    date: '2026-12-07',
    headline: 'Execução SQL confiável, senhas salvas com segurança e O que há de novo',
    items: [
      {
        kind: 'fix',
        title: 'Execução instantânea de SELECT em tabelas grandes e com BLOBs',
        description:
          'Consultas SELECT sem FIRST/ROWS agora aplicam limite automático seguro (500 registros) com timeout de 30s, evitando travamentos em tabelas extensas como RECIBOS.',
      },
      {
        kind: 'feature',
        title: 'Salvar senha do banco com criptografia nativa do Windows',
        description:
          'Marque "Salvar senha com segurança neste computador" ao registrar ou conectar um banco para reconectar com 1 clique sem redigitar a senha (armazenada com DPAPI/safeStorage).',
      },
      {
        kind: 'feature',
        title: 'Tela "O que há de novo" a cada atualização',
        description:
          'Sempre que você atualizar o IBForge Studio para uma nova versão, exibimos um resumo das novidades e correções — também acessível pelo menu Sistema.',
      },
      {
        kind: 'improvement',
        title: 'Feedback visual ao executar SQL',
        description:
          'O botão Executar (F9) e a área de resultados agora exibem indicador de carregamento enquanto o Firebird processa a consulta.',
      },
    ],
  },
  {
    version: '1.2.1',
    date: '2026-12-07',
    headline: 'Correção de colunas BLOB binárias e ícone nativo no Windows',
    items: [
      {
        kind: 'fix',
        title: 'Serialização segura de BLOBs binários no IPC',
        description:
          'Corrige o erro "reply was never sent" ao consultar tabelas com colunas BLOB binárias (SUB_TYPE 0) no Firebird.',
      },
      {
        kind: 'fix',
        title: 'Ícone do IBForge Studio no executável e barra de tarefas',
        description:
          'Embute o ícone multi-resolução diretamente no .exe e no atalho do Windows.',
      },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-07',
    headline: 'Nova identidade visual e splash screen animado',
    items: [
      {
        kind: 'feature',
        title: 'Nova logo Forged Firebird Core',
        description:
          'Ícone vetorial moderno integrado no cabeçalho, favicon, janelas e instalador.',
      },
      {
        kind: 'feature',
        title: 'Splash screen animado na abertura',
        description:
          'Janela inicial animada com carregamento progressivo antes de exibir a IDE principal.',
      },
    ],
  },
  {
    version: '1.1.1',
    date: '2026-12-04',
    headline: 'Workspace limpo sem perfis fictícios legados',
    items: [
      {
        kind: 'fix',
        title: 'Remoção de perfis simulados legados',
        description:
          'Remove automaticamente bancos de exemplo antigos do workspace, mantendo apenas suas conexões reais.',
      },
    ],
  },
];
