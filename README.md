# ERP Controladoria & Financeiro

Sistema web em **Google Apps Script** para a Controladoria e o Financeiro: parque de máquinas de cartão, solicitações de troca, substituições, controle de extratos bancários, base de unidades e usuários com permissões — tudo com os dados em JSON no Google Drive.

Front-end em **HTML, CSS e JavaScript puros** (sem frameworks). O servidor é dividido em serviços (`3x_Svc_*.gs`) atrás de uma única API (`90_Api.gs`) que confere a permissão de cada chamada.

> **Dados 100% fictícios.** Este repositório não contém nenhum dado real, e-mail, ID de pasta ou credencial. Os JSON de exemplo são gerados por `gerar_dados_exemplo.py`; qualquer semelhança com pessoas, unidades ou valores é coincidência.

## Como foi construído
Este projeto foi desenvolvido com assistência de IA generativa: eu defini o problema, a arquitetura e as regras de negócio, revisei o código, testei e ajustei.

## Funcionalidades

- **Máquinas de Cartão** (página com abas):
  - *Parque de máquinas*: cadastro, alteração com motivo, baixa e reativação; histórico de cada máquina; nº de série como identificador e PDV como atributo (com controle de reuso).
  - *Solicitações de troca*: abertura, status, protocolo, alertas de solicitação duplicada e máquina fora de uso; exportação para planilha.
  - *Substituição de máquinas*: registra a máquina que saiu e a que entrou (nova, já cadastrada ou mesma máquina com PDV novo) e atualiza o parque na hora; exclusão desfaz no parque.
  - *Inconsistências*: PDV/série duplicados, máquinas sem unidade, unidades inativas etc.
  - *Solicitação de máquinas*: pedidos de máquina nova, inclusive os que chegam pelo formulário externo.
  - *Coleta de máquinas*: respostas do formulário de atualização comparadas com o parque.
  - *Operações*: resumo das transações (cartão e Pix) por PDV e mês.
- **Controle de Extratos**: grade anual por conta, pendências, cadastro de contas e instituições, e **solicitação de extratos por e-mail** com modelos por banco e histórico de envios.
- **Base de unidades**: o Administrador confere a base nova (`igrejas_nova.json`), vê as diferenças e confirma ou recusa; a base anterior é arquivada.
- **Publicação para o painel de máquinas** do [Portal de Dashboards](https://github.com/alanmsilva94/portal-dashboards-financeiros): rotina de hora em hora que só grava quando os dados mudam (hash).
- **Usuários e permissões** por e-mail, configurados na própria tela.
- **Gravação segura**: `LockService`, controle otimista por `rev` (recusa sobrescrever o trabalho de outra pessoa), cache com versão por arquivo e cópias semanais automáticas.
- Layout responsivo, tema claro/escuro, menu lateral com contadores.

## Arquitetura

```
Navegador (HTML/CSS/JS)  --google.script.run-->  90_Api.gs  -->  Svc_*.gs  -->  20_Db.gs  -->  JSON no Google Drive
```

```
erp-controladoria-financeiro/
├── apps_script/
│   ├── 00_Config.gs ... 05_Util.gs     configuração, instalação e utilitários
│   ├── 10_Auth.gs, 35_Svc_Usuarios.gs  acesso por e-mail e permissões
│   ├── 20_Db.gs                        repositório JSON (trava, rev, cache)
│   ├── 30..44_Svc_*.gs                 serviços (máquinas, solicitações, extratos, e-mails, painel...)
│   ├── 39_Migracao_Parque.gs           migração única da planilha para o parque
│   ├── 40_Rotinas.gs                   gatilhos (cópia semanal, publicação do painel)
│   ├── 90_Api.gs, 99_Router.gs         API única e rotas (?p=)
│   └── index.html, ui_*.html           telas
├── gerar_dados_exemplo.py              gera os JSON fictícios
└── dados_exemplo/                     base de unidades, parque e administrador de exemplo
```

## Como executar

1. Gere os dados de exemplo (Python 3.10+, só biblioteca padrão): `python gerar_dados_exemplo.py`.
2. Crie um projeto em [script.google.com](https://script.google.com) e copie os arquivos de `apps_script/` (os `.gs` como arquivos de script e os `.html` como HTML).
3. Crie no Drive uma pasta de dados (privada), troque `ID_DA_PASTA_DE_DADOS` em `01_Instalar.gs` pelo ID dela e rode `instalar()` no editor (grava a propriedade `PASTA_DADOS_ID` e organiza as subpastas).
4. Ajuste `DOMINIO` em `00_Config.gs`. Em `dados_exemplo/sistema/usuarios.json`, troque o e-mail do administrador pelo seu.
5. Suba `dados_exemplo/` para a pasta de dados mantendo as subpastas (`maquinas/`, `sistema/`) e confirme a base em *Configurações › Base de igrejas*.
6. *Implantar → Nova implantação → App da Web*: executar como **Eu**, acesso para a sua organização.

Os formulários públicos que alimentam o ERP estão em [formularios-maquinas-cartao](https://github.com/alanmsilva94/formularios-maquinas-cartao).

## Tecnologias

Google Apps Script (HtmlService, DriveApp, LockService, CacheService, MailApp, gatilhos) · HTML5 · CSS3 · JavaScript (ES2020) · Python 3

## Segurança e privacidade

- Nenhum dado real, e-mail, ID de pasta/implantação ou chave consta no repositório (os IDs ficam nas Propriedades do script).
- Toda chamada passa por `api()`, que confere o usuário e a permissão no servidor; o usuário nunca acessa o Drive.
- Os dados ficam no Drive do dono do projeto, com histórico de versões do próprio Drive e cópias semanais.

## Licença

MIT — veja [LICENSE](LICENSE).
