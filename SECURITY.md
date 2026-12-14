# Política de Segurança — IBForge Studio

## Versões Suportadas

| Versão | Suporte de Segurança |
| ------ | -------------------- |
| 1.x    | Suportada            |

## Arquitetura de Segurança

- **Isolamento do Renderer**: todas as janelas Electron utilizam `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` e Content Security Policy (CSP) restritiva.
- **Proteção de Credenciais**: senhas de conexões Firebird e chaves de API opcionais são criptografadas com `electron.safeStorage` (DPAPI no Windows / Keychain / libsecret) e nunca são gravadas em texto puro.
- **Proteção de Arquivos Locais**: leituras e gravações via IPC exigem seleção explícita via diálogo nativo ou associação de arquivo do sistema operacional (lista de caminhos aprovados por sessão).
- **Redação em Logs**: o logger estruturado e o pacote de diagnóstico redatam automaticamente senhas, tokens, cabeçalhos de autorização e chaves API.
- **Assistente IA Opt-In**: desativado por padrão; bloqueia endereços internos fora de loopback (para Ollama local) e exige HTTPS em provedores externos.
- **Atualizações Seguras**: verificações de atualização validam origem confiável e integridade SHA-256 antes da instalação.

## Como Reportar Vulnerabilidades

Não abra issues públicas para vulnerabilidades de segurança. Utilize a aba **Security > Advisories** do repositório GitHub ou entre em contato diretamente com os mantenedores descrevendo:

1. Passos para reproduzir o problema.
2. Versão do IBForge Studio e do Firebird utilizados.
3. Impacto estimado e possível mitigação.
