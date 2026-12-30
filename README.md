![Fichário — API de contatos com agenda web](.github/banner.png)

# Fichário — API de contatos com agenda web

[![Testes](https://github.com/CodeWhispering/contacts-api/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/contacts-api/actions/workflows/testes.yml)

API REST de contatos em Node.js com SQLite embutido, e uma agenda web com cara de fichário de mesa. Ela valida telefones brasileiros (DDD, celular com 9, 0800), avisa sobre contatos duplicados, organiza por grupos, mostra os próximos aniversários e importa/exporta vCard e CSV no formato do celular, do Google Contatos e do Outlook.

![Fichário — lista e ficha do contato](screenshots/desktop.png)

## O problema

Contatos ficam espalhados entre o celular, o Google, planilhas e o Outlook, cada um num formato. Juntar tudo gera números sem DDD, celulares antigos sem o 9, e-mails com erro de digitação e a mesma pessoa cadastrada três vezes. O Fichário resolve esse caso:

- normaliza cada telefone numa forma única (`+5511987654321`), qualquer que seja o jeito em que foi digitado;
- avisa quando o telefone ou o e-mail já pertence a outro contato, antes de salvar;
- importa arquivos reais de celular e planilha com uma **prévia**, que mostra o que entra, o que já existia e o que foi descartado (e por quê).

## Funcionalidades

**Contatos**
- Nome, cargo, empresa, notas, favorito e até 10 telefones e 10 e-mails, cada um com tipo (celular, WhatsApp, trabalho, casa…).
- **Telefones brasileiros**: aceita `(11) 98765-4321`, `11987654321`, `+55 11 98765-4321`, `0 21 11 98765-4321`, `0800 123 4567`, `4004-1234` e internacionais com `+`. Recusa DDD inexistente, número sem DDD e celular sem o 9, com uma mensagem clara para cada caso.
- **E-mails** validados e normalizados, com sugestão para erros comuns (`gmial.com` → `gmail.com`).
- **Aniversário** com ou sem ano (`1990-03-15` ou `--03-15`). Quem nasceu em 29/02 é lembrado em 28/02 nos anos não bissextos.
- **Duplicados**: criar ou editar com um telefone/e-mail que já é de outro contato devolve **409** com quem é. A interface oferece “Abrir” ou “Salvar mesmo assim” (`?allowDuplicates=true`). Um duplicado aceito não é avisado de novo nas próximas edições.

**Lista e busca**
- Busca sem acento em nome, empresa, cargo, e-mail e notas (`conceicao` acha “Conceição”), e por **pedaço do número** (`98765`).
- Índice A–Z, filtros por grupo e favoritos, ordem por nome, recentes ou empresa, e paginação.

**Grupos e aniversários**
- Grupos com cor. O nome é único sem diferenciar acento ou maiúsculas. Apagar um grupo não apaga os contatos.
- Próximos aniversários (1 a 366 dias), com a idade quando o ano é conhecido.

**Arquivos**
- **Exporta** vCard 3.0 (abre no celular, no Google e no Outlook) e CSV com `;` e BOM, que abre direto no Excel em português. As células são protegidas contra injeção de fórmula.
- **Importa** vCard 2.1, 3.0 e 4.0, incluindo:
  - nomes com acento em *quoted-printable* (comum em exportações do Android);
  - linhas dobradas;
  - grupos `item1.TEL`;
  - aniversário sem ano da Apple.
- **Importa** CSV no próprio formato, do **Google Contatos** e do **Outlook**. O separador (`;`, `,` ou tab) é detectado sozinho, e as datas `dd/mm/aaaa` e `m/d/aaaa` são aceitas.
- Na importação, telefones, e-mails e datas inválidos são descartados com aviso (o contato entra sem eles). Duplicados, do banco ou do próprio arquivo, são pulados. Os grupos do arquivo são criados.
- Na agenda web, um CSV salvo pelo Excel em Windows-1252 é relido com a codificação certa, sem estragar acentos.

**Agenda web**
- Lista com índice, ficha pautada com links para ligar, WhatsApp, e-mail e copiar, e edição com validação enquanto você digita.
- Importação com prévia, organização de grupos e exportação.
- Funciona no celular, com lista e ficha em telas separadas.

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/contacts` | Lista (`q`, `letter`, `group`, `favorites`, `sort`, `page`, `pageSize`) com contagem por letra |
| `POST` | `/api/contacts` | Cria (`?allowDuplicates=true` para ignorar o aviso de duplicado) |
| `GET` | `/api/contacts/:id` | Contato completo, com o próximo aniversário |
| `PATCH` | `/api/contacts/:id` | Altera só os campos enviados (listas são substituídas inteiras) |
| `DELETE` | `/api/contacts/:id` | Apaga |
| `GET` | `/api/contacts/:id/vcard` | Baixa o contato em `.vcf` |
| `GET` / `POST` | `/api/groups` | Lista (com quantidade) / cria |
| `PATCH` / `DELETE` | `/api/groups/:id` | Renomeia ou troca a cor / apaga |
| `GET` | `/api/birthdays?days=30` | Próximos aniversários |
| `GET` | `/api/export?format=vcf\|csv&group=` | Exporta tudo ou um grupo |
| `POST` | `/api/import?dryRun=true` | Importa `text/vcard` ou `text/csv` (até 2 MB e 5.000 contatos) |
| `GET` | `/api/health`, `/api/openapi.json` | Situação e especificação OpenAPI 3.1 (sempre públicos) |

Erros seguem o formato `{ "error": { "code", "message", "details" } }`. Em **422**, `details` traz a mensagem de cada campo, inclusive dentro das listas (`"phones.1.number"`).

### Exemplos

```bash
curl -X POST http://localhost:3009/api/contacts \
  -H "Content-Type: application/json" \
  -d '{"name":"Ana Souza","phones":["11 98765-4321"],"emails":["ana@exemplo.com.br"],"birthday":"--07-21"}'
```

```json
{
  "id": 1,
  "name": "Ana Souza",
  "phones": [
    { "label": "celular", "number": "+5511987654321", "display": "(11) 98765-4321", "whatsapp": "https://wa.me/5511987654321" }
  ],
  "emails": [{ "label": "pessoal", "address": "ana@exemplo.com.br" }],
  "birthday": "--07-21",
  "nextBirthday": { "date": "2027-07-21", "inDays": 230, "turns": null }
}
```

(Resposta resumida.)

```bash
# Prévia da importação de um arquivo exportado do celular
curl -X POST "http://localhost:3009/api/import?dryRun=true" \
  -H "Content-Type: text/vcard" --data-binary @contatos.vcf

# Exportar para o Excel
curl -OJ "http://localhost:3009/api/export?format=csv"
```

A importação exige `Content-Type` `text/vcard`, `text/csv` ou `application/octet-stream` e espera o texto em UTF-8. Esses tipos não podem ser enviados por um formulário de outro site sem passar pelo CORS.

## Tecnologias

- **Node.js 22** sem dependências de produção no servidor: `node:http`, `node:sqlite` e `node:crypto`
- **SQLite** com migrações versionadas, chaves estrangeiras e transações
- **Vite** e JavaScript puro (ES Modules) na agenda. As regras de telefone, e-mail e contato ficam em `server/shared/`, sem `node:*`, e são usadas pelo servidor e pela página.
- Fontes Instrument Serif, Public Sans e Courier Prime via Fontsource
- **Vitest** e **jsdom** nos testes

## Configuração

Copie `.env.example` para `.env` se quiser mudar algo. Nenhuma variável é obrigatória.

| Variável | Padrão | Uso |
|---|---|---|
| `PORT` / `HOST` | `3009` / `127.0.0.1` | Onde o servidor escuta |
| `DATABASE_FILE` | `data/contacts.db` | Arquivo do banco (criado automaticamente) |
| `API_TOKEN` | vazio | Com valor (mínimo de 16 caracteres), todas as rotas exigem `Authorization: Bearer <token>`. A agenda pede o token e o guarda só na aba. **Defina antes de expor na rede**. Com `HOST` fora do seu computador, o servidor não sobe sem ele |
| `TIME_ZONE` | `America/Sao_Paulo` | Fuso usado para “hoje” e para os aniversários |
| `CORS_ORIGINS` | vazio | Origens liberadas para chamar a API pelo navegador, separadas por vírgula |
| `RATE_LIMIT` | `120` | Requisições por minuto por cliente |
| `TRUST_PROXY` | `false` | Use `true` atrás de um proxy reverso |

## Instalação e execução

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto.

Requisitos: **Node.js 22.13 ou mais novo** (por causa do `node:sqlite`) e npm. Funciona no Windows, Linux e macOS.

```bash
git clone https://github.com/CodeWhispering/contacts-api.git
cd contacts-api
npm install
npm run dev      # API (3009) + agenda (5173) — abra http://localhost:5173
```

Produção:

```bash
npm run build
npm start        # API e agenda em http://localhost:3009
```

O Node 22 marca o `node:sqlite` como experimental; o servidor esconde só esse aviso.

## Estrutura

```
contacts-api/
├── server/
│   ├── index.js         # .env, banco e servidor
│   ├── app.js           # Rotas, token, importação e exportação
│   ├── contacts.js      # Repositório SQLite: contatos, grupos, busca, duplicados, aniversários, importação
│   ├── vcard.js         # Leitura (2.1/3.0/4.0) e escrita (3.0) de vCard
│   ├── csv.js           # CSV: leitura (próprio, Google, Outlook) e escrita para o Excel
│   ├── shared/          # Regras usadas pelo servidor e pela página
│   │   ├── phone.js     # Telefones: DDDs, celular, serviços, internacionais
│   │   ├── email.js     # Validação e sugestão de domínio
│   │   ├── contact.js   # Validação completa ou parcial do contato
│   │   └── text.js      # Busca sem acento, letra do índice, iniciais
│   ├── db.js            # Abertura do banco, migrações e transações
│   ├── openapi.js       # Especificação OpenAPI 3.1
│   └── http.js          # Roteador, JSON, CORS, limite de requisições, estáticos
├── src/                 # Agenda web (main.js, cliente da API, formatação, leitura de arquivo)
└── tests/               # Vitest + arquivos de exemplo em tests/fixtures
```

## Testes

```bash
npm test
```

56 testes:

- **Regras**: telefones (formas aceitas e cada mensagem de erro), e-mails e sugestões, aniversário e validação do contato com os erros por campo.
- **vCard e CSV**: escape, dobra de linha em 75 bytes sem partir acentos, ida e volta, e arquivos de exemplo no formato do Android 2.1, iPhone 3.0, vCard 4.0, Google Contatos e Outlook.
- **API real** com SQLite em memória e data fixa:
  - criação, 422/415/404/400, duplicados (409 e `allowDuplicates`);
  - busca sem acento e por dígitos, letra, favoritos, ordenação e paginação;
  - grupos e aniversários;
  - exportação e importação (prévia, grupos criados, duplicados do banco e do arquivo, detecção de formato);
  - token e OpenAPI.
- **Infraestrutura HTTP** compartilhada.
- **Agenda em jsdom** contra a API real (rodando num processo separado):
  - ficha, busca e índice;
  - formulário com validação, sugestão de e-mail e duplicado;
  - favoritar, vCard e exclusão;
  - importação com prévia, grupos e filtros;
  - um único pedido de token para várias requisições;
  - leitura de CSV em Windows-1252.

Os arquivos em `tests/fixtures` seguem o formato real dessas exportações, mas as pessoas e os números são fictícios.

## Capturas de tela

As pessoas e os números das capturas são fictícios, criados só para as imagens.

| Novo contato com aviso de duplicado | Importação com prévia |
|---|---|
| ![Formulário](screenshots/form.png) | ![Importação](screenshots/import.png) |

| Celular: lista | Celular: ficha |
|---|---|
| ![Lista no celular](screenshots/mobile.png) | ![Ficha no celular](screenshots/mobile-card.png) |

## Licença

MIT — veja [LICENSE](LICENSE).
