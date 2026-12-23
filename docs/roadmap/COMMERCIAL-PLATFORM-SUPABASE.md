# Plataforma comercial do IBForge Studio — especificação e roadmap

## Objetivo

Implementar uma infraestrutura comercial real para o IBForge Studio, preservando o aplicativo e seus recursos atuais. O produto deverá atender desenvolvedores individuais e empresas, com contas, planos, assinaturas, licenças, ativação de dispositivos, pagamentos inicialmente manuais e administração centralizada.

Este documento é a especificação de referência. A execução está dividida nas issues relacionadas a este roadmap.

## Restrições obrigatórias

- Priorizar a conta Supabase já existente: Auth, PostgreSQL e Edge Functions quando apropriado.
- Usar Render somente se uma necessidade técnica concreta justificar.
- Não contratar serviços, habilitar recursos pagos, cadastrar cartões ou gerar despesas sem autorização expressa.
- Verificar a documentação e os limites/preços atuais do Supabase antes de depender de qualquer recurso.
- Não duplicar backend ou infraestrutura sem necessidade.
- Não expor service_role, secret keys ou credenciais administrativas no desktop.
- Não armazenar as API Keys de IA dos clientes no Supabase.
- Não tratar comprovante enviado como confirmação de pagamento: a ativação depende de conferência real pelo administrador.
- Não destruir, substituir ou quebrar recursos existentes; auditar antes de alterar.

## Arquitetura alvo

### Aplicativo desktop

Responsável por interface, conexões aos bancos, editor SQL, IA, configurações, autenticação do usuário, ativação do dispositivo, consulta de licença e aplicação da experiência conforme permissões.

### Supabase

Responsável por autenticação, perfis, catálogo de planos, recursos e limites, solicitações/assinaturas, licenças, dispositivos, pagamentos, cupons, organizações/equipes quando aprovadas e trilha de auditoria.

### Edge Functions

Executar operações privilegiadas no servidor: ativação e revogação de dispositivos, consulta de entitlement/licença, ações administrativas, confirmação de pagamento e demais operações que não possam confiar no cliente. Cada função deve validar JWT, identidade, autorização e payload.

### IA

Modelo inicial BYOK (Bring Your Own Key): cada cliente configura sua própria chave do provedor. A chave fica somente no armazenamento seguro local do sistema operacional. O entitlement determina se o recurso de IA pode ser utilizado; o consumo é faturado diretamente pelo provedor ao cliente. Não implementar proxy ou créditos centralizados nesta etapa.

## Planos iniciais propostos

Os dados devem ser configuráveis no banco e no painel administrativo; nomes, preços, limites e recursos não podem ficar hardcoded no aplicativo.

| Plano | Preço inicial de referência | Limite inicial |
|---|---:|---|
| FREE | R$ 0,00 | Recursos básicos; sem IA |
| PRO | R$ 39,90/mês | IA e recursos avançados; até 2 dispositivos |
| BUSINESS | R$ 89,90/mês | Recursos empresariais; até 5 dispositivos |

Os valores são parâmetros iniciais sujeitos a alteração administrativa, não contratos definitivos. Preparar ciclos mensal/anual, descontos e novos planos. A modelagem deve permitir organizações e licenças por equipe no futuro, sem presumir que a cobrança empresarial por assento já está implementada.

## Domínios funcionais

1. Auditoria do aplicativo e do projeto Supabase existentes.
2. Modelagem PostgreSQL, migrações, índices, constraints e RLS.
3. Autenticação, perfil e provisionamento automático do plano Free.
4. Catálogo de planos e serviço central de entitlements.
5. Licenciamento, ativação, revogação e limite de dispositivos.
6. IA BYOK e armazenamento seguro local de segredos.
7. Solicitação de contratação e pagamento manual por PIX.
8. Painel administrativo e trilha de auditoria.
9. Área Minha Conta, planos, dispositivos e pagamentos.
10. Validação offline e degradação segura.
11. Testes, documentação, implantação e operação.

## Modelo de dados de referência

Entidades candidatas (ajustar após auditoria para evitar redundância):
- profiles: extensão do perfil Auth, com FK para auth.users.
- plans: slug, nome, descrição, preços por ciclo, status e configuração.
- plan_features: chaves de recursos e configuração/limites por plano.
- subscriptions: usuário, plano, ciclo, status, período e datas.
- licenses: entitlement/licença vinculada ao usuário/assinatura.
- devices: identificador de instalação, nome amigável, versão, ativação, último contato e revogação.
- payment_requests ou payments: solicitação, valor, moeda, método, referência, estado, conferência e aprovador.
- coupons: código, regra de desconto, validade e limites de uso.
- audit_logs: ator, alvo, ação, entidade, detalhes minimizados e timestamp.
- admin_roles/administrators: autorização administrativa controlada no servidor, sem confiar em user_metadata editável.

A estrutura final deve usar UUIDs quando apropriado, FKs, constraints, índices e timestamps consistentes. Não guardar dados de cartão. Não guardar chaves de IA. Comprovantes, se futuramente aceitos, exigem avaliação específica de privacidade, acesso e retenção.

## Segurança obrigatória

- RLS habilitado em todas as tabelas expostas por APIs.
- Políticas por propriedade e papel, não apenas por estar autenticado.
- Políticas UPDATE com USING e WITH CHECK.
- Usuários não podem alterar plano, assinatura, licença, pagamento aprovado ou papel administrativo.
- A autorização administrativa deve ser controlada no servidor (por exemplo, tabela protegida/claims confiáveis), nunca por user_metadata.
- service_role/secret keys apenas em ambiente server-side protegido.
- Edge Functions validam JWT, autorização, limites, estado atual e idempotência.
- Registrar ações administrativas e eventos sensíveis sem armazenar segredos.
- Preferir funções simples; SECURITY DEFINER somente se indispensável, com search_path fixo e validação rigorosa.
- Não confiar no frontend para limitar dispositivos, ativar plano ou autorizar recursos premium.

## Licenciamento e dispositivos

Cada instalação recebe um identificador aleatório persistente, não derivado exclusivamente de MAC address ou hostname. O servidor controla ativações concorrentes e deve fazer a operação atomicamente para impedir corrida no limite de dispositivos. O usuário pode consultar e revogar instalações antigas. A política inicial de tolerância offline é configurável (referência: 7 dias), com cache de entitlement assinado/validável e expiração clara. Falhas de internet não bloqueiam imediatamente o editor SQL nem conexões locais. Ao expirar o premium, preservar dados e conexões locais e degradar para o Free quando possível.

## Pagamentos na primeira versão

Fluxo manual: usuário solicita plano/ciclo; sistema registra valor e condições vigentes; exibe instruções PIX configuradas pelo administrador; cliente informa que pagou; administrador confere o crédito real fora do aplicativo e aprova/recusa; aprovação idempotente atualiza assinatura/licença e gera auditoria. Não integrar gateway, não gerar cobrança real e não ativar mediante upload de comprovante isolado nesta etapa. Preparar interfaces para gateway futuro, sem integração fictícia.

## Experiência do cliente

- Cadastro/login/recuperação de senha.
- Plano e situação atual.
- Solicitação de upgrade/renovação.
- Dispositivos ativados e opção de revogar.
- Histórico de pagamentos e validade.
- Configuração BYOK separada da conta comercial.
- Mensagens claras quando recurso exigir upgrade ou validação online.

## Administração

Acesso restrito e autorizado no servidor. Dashboard com dados reais; pesquisa de clientes; consulta e suspensão/reativação; gestão de planos/recursos/preços; análise e aprovação manual de pagamentos; gerenciamento de dispositivos/licenças; concessão promocional; auditoria. Não inventar métricas nem permitir autoelevação de privilégios.

## Organizações e equipes — preparação

O produto deve poder evoluir para clientes empresariais com organização, administrador, membros, convites, papéis, assentos/licenças e revogação de acesso. A primeira entrega pode manter assinatura individual se isso reduzir risco, mas não deve fechar a arquitetura para equipes. Não implementar cobrança por assento sem definição posterior.

## Estratégia de implementação

Executar na ordem das issues deste roadmap:
1. Auditoria do app e do Supabase.
2. Modelo de dados e segurança.
3. Auth e perfil.
4. Planos e entitlements.
5. Licenças e dispositivos.
6. BYOK e gates de IA.
7. Solicitação de plano e pagamentos manuais.
8. Painel administrativo.
9. Área Minha Conta.
10. Offline.
11. Testes, documentação e checklist de lançamento.

Cada etapa exige plano de alteração, implementação incremental, testes, revisão de segurança e relatório de arquivos/recursos alterados. Não avançar com regressões conhecidas.

## Critérios globais de aceite

- Fluxos funcionam com dados reais do Supabase, sem telas demonstrativas.
- RLS e autorização server-side são testadas com usuário comum, outro usuário e administrador.
- Usuário Free é provisionado automaticamente.
- Usuário não consegue promover a própria assinatura/licença ou ativar dispositivos além do limite.
- Aprovação manual de pagamento é auditada e idempotente.
- API Keys de IA nunca são enviadas ao Supabase ou gravadas em logs.
- Falha de internet não bloqueia recursos locais básicos.
- Nenhum serviço pago é ativado sem autorização.
- Testes e limitações são reportados com transparência.
