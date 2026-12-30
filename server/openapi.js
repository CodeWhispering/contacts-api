/** Descrição OpenAPI 3.1 (servida em /api/openapi.json). */
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ 'application/json': { schema } });
const error = (description) => ({ description, content: json(ref('Error')) });
const id = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'integer' } });
const queryParam = (name, schema, description) => ({ name, in: 'query', schema, ...(description ? { description } : {}) });
const secured = { security: [{ bearer: [] }] };
const allowDuplicates = queryParam('allowDuplicates', { type: 'boolean', default: false }, 'Salva mesmo se outro contato já tiver o mesmo telefone ou e-mail.');

const PHONE_LABELS = ['celular', 'whatsapp', 'trabalho', 'casa', 'outro'];
const EMAIL_LABELS = ['pessoal', 'trabalho', 'outro'];
const COLORS = ['tomato', 'ochre', 'olive', 'teal', 'indigo', 'plum', 'slate'];

const Phone = {
  type: 'object',
  properties: {
    label: { type: 'string', enum: PHONE_LABELS },
    number: { type: 'string', description: 'Forma canônica: +5511987654321, 08001234567, 40041234 ou +<país><número>' },
    display: { type: 'string', example: '(11) 98765-4321' },
    whatsapp: { type: ['string', 'null'], description: 'Link wa.me para celulares brasileiros' },
  },
};

const Contact = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    name: { type: 'string', maxLength: 120 },
    letter: { type: 'string', description: 'Letra do índice (A–Z ou #)' },
    company: { type: 'string', maxLength: 120 },
    jobTitle: { type: 'string', maxLength: 120 },
    notes: { type: 'string', maxLength: 2000 },
    favorite: { type: 'boolean' },
    birthday: { type: ['string', 'null'], description: 'AAAA-MM-DD ou --MM-DD (sem o ano)' },
    nextBirthday: { type: 'object', properties: { date: { type: 'string', format: 'date' }, inDays: { type: 'integer' }, turns: { type: ['integer', 'null'] } } },
    phones: { type: 'array', items: Phone },
    emails: { type: 'array', items: { type: 'object', properties: { label: { type: 'string', enum: EMAIL_LABELS }, address: { type: 'string', format: 'email' } } } },
    groups: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, color: { type: 'string' } } } },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

const ContactInput = {
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: {
    name: { type: 'string', maxLength: 120 },
    company: { type: 'string', maxLength: 120 },
    jobTitle: { type: 'string', maxLength: 120 },
    notes: { type: 'string', maxLength: 2000 },
    favorite: { type: 'boolean' },
    birthday: { type: ['string', 'null'], example: '1990-03-15' },
    phones: {
      type: 'array',
      maxItems: 10,
      items: { type: 'object', properties: { label: { type: 'string', enum: PHONE_LABELS }, number: { type: 'string', example: '(11) 98765-4321' } }, required: ['number'] },
    },
    emails: {
      type: 'array',
      maxItems: 10,
      items: { type: 'object', properties: { label: { type: 'string', enum: EMAIL_LABELS }, address: { type: 'string', example: 'ana@exemplo.com.br' } }, required: ['address'] },
    },
    groups: { type: 'array', maxItems: 20, items: { type: 'integer' }, description: 'Ids dos grupos' },
  },
};

const Group = { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string', maxLength: 40 }, color: { type: 'string', enum: COLORS }, count: { type: 'integer' } } };
const GroupInput = { type: 'object', additionalProperties: false, properties: { name: { type: 'string', maxLength: 40 }, color: { type: 'string', enum: COLORS } } };

const ImportReport = {
  type: 'object',
  properties: {
    format: { type: 'string', enum: ['vcf', 'csv'] },
    dryRun: { type: 'boolean' },
    total: { type: 'integer' },
    created: { type: 'integer', description: 'Criados (ou que seriam criados, na prévia)' },
    duplicates: { type: 'array', items: { type: 'object', properties: { line: { type: 'integer' }, name: { type: 'string' }, match: { type: 'string' }, by: { type: 'string', enum: ['phone', 'email', 'arquivo'] } } } },
    invalid: { type: 'array', items: { type: 'object', properties: { line: { type: 'integer' }, name: { type: 'string' }, message: { type: 'string' } } } },
    warnings: { type: 'array', items: { type: 'object', properties: { line: { type: 'integer' }, name: { type: 'string' }, message: { type: 'string' } } } },
    groupsCreated: { type: 'array', items: { type: 'string' } },
    preview: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, phone: { type: ['string', 'null'] }, email: { type: ['string', 'null'] } } } },
  },
};

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Fichário — API de contatos',
    version: '1.0.0',
    description:
      'Agenda de contatos com telefones brasileiros validados (DDD, celular com 9, 0800), e-mails, grupos, aniversários, detecção de duplicados e importação/exportação em vCard e CSV.',
    license: { name: 'MIT' },
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Exigido só quando o servidor define API_TOKEN.' } },
    schemas: {
      Contact,
      ContactInput,
      Group,
      GroupInput,
      ImportReport,
      Error: {
        type: 'object',
        properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: ['object', 'null'], description: 'Em 422, a mensagem de cada campo (ex.: "phones.0.number")' } } } },
      },
    },
  },
  paths: {
    '/api/health': { get: { summary: 'Situação do serviço', responses: { 200: { description: 'OK' } } } },
    '/api/contacts': {
      get: {
        ...secured,
        summary: 'Lista contatos (busca sem acentos e por dígitos do telefone)',
        parameters: [
          queryParam('q', { type: 'string', maxLength: 100 }),
          queryParam('letter', { type: 'string', pattern: '^[A-Za-z#]$' }),
          queryParam('group', { type: 'integer' }),
          queryParam('favorites', { type: 'boolean' }),
          queryParam('sort', { type: 'string', enum: ['name', 'recent', 'company'], default: 'name' }),
          queryParam('page', { type: 'integer', minimum: 1, default: 1 }),
          queryParam('pageSize', { type: 'integer', minimum: 1, maximum: 100, default: 50 }),
        ],
        responses: { 200: { description: 'Página de resumos, total, páginas, contagem por letra e totais gerais' }, 400: error('Parâmetro inválido'), 401: error('Token ausente ou inválido') },
      },
      post: {
        ...secured,
        summary: 'Cria um contato',
        parameters: [allowDuplicates],
        requestBody: { required: true, content: json(ref('ContactInput')) },
        responses: { 201: { description: 'Criado', content: json(ref('Contact')) }, 409: error('Possível duplicado (details.matches)'), 415: error('Não é JSON'), 422: error('Campos inválidos') },
      },
    },
    '/api/contacts/{id}': {
      parameters: [id()],
      get: { ...secured, summary: 'Contato completo', responses: { 200: { description: 'OK', content: json(ref('Contact')) }, 404: error('Não encontrado') } },
      patch: {
        ...secured,
        summary: 'Altera só os campos enviados (listas são substituídas inteiras)',
        parameters: [allowDuplicates],
        requestBody: { required: true, content: json(ref('ContactInput')) },
        responses: { 200: { description: 'OK', content: json(ref('Contact')) }, 404: error('Não encontrado'), 409: error('Possível duplicado'), 422: error('Campos inválidos') },
      },
      delete: { ...secured, summary: 'Apaga o contato', responses: { 204: { description: 'Apagado' }, 404: error('Não encontrado') } },
    },
    '/api/contacts/{id}/vcard': {
      parameters: [id()],
      get: { ...secured, summary: 'Baixa o contato em vCard 3.0', responses: { 200: { description: 'Arquivo .vcf', content: { 'text/vcard': {} } }, 404: error('Não encontrado') } },
    },
    '/api/groups': {
      get: { ...secured, summary: 'Grupos com a quantidade de contatos', responses: { 200: { description: 'OK' } } },
      post: { ...secured, summary: 'Cria um grupo', requestBody: { required: true, content: json(ref('GroupInput')) }, responses: { 201: { description: 'Criado', content: json(ref('Group')) }, 409: error('Nome repetido'), 422: error('Campos inválidos') } },
    },
    '/api/groups/{id}': {
      parameters: [id()],
      patch: { ...secured, summary: 'Renomeia ou troca a cor', requestBody: { required: true, content: json(ref('GroupInput')) }, responses: { 200: { description: 'OK', content: json(ref('Group')) }, 404: error('Não encontrado'), 409: error('Nome repetido') } },
      delete: { ...secured, summary: 'Apaga o grupo (os contatos continuam)', responses: { 204: { description: 'Apagado' }, 404: error('Não encontrado') } },
    },
    '/api/birthdays': {
      get: { ...secured, summary: 'Próximos aniversários', parameters: [queryParam('days', { type: 'integer', minimum: 1, maximum: 366, default: 30 })], responses: { 200: { description: 'OK' } } },
    },
    '/api/export': {
      get: {
        ...secured,
        summary: 'Exporta todos os contatos (ou um grupo)',
        parameters: [queryParam('format', { type: 'string', enum: ['vcf', 'csv'], default: 'vcf' }), queryParam('group', { type: 'integer' })],
        responses: { 200: { description: 'Arquivo .vcf (vCard 3.0) ou .csv (";" e BOM, abre no Excel)', content: { 'text/vcard': {}, 'text/csv': {} } } },
      },
    },
    '/api/import': {
      post: {
        ...secured,
        summary: 'Importa vCard (2.1, 3.0, 4.0) ou CSV (próprio, Google Contatos, Outlook)',
        parameters: [queryParam('dryRun', { type: 'boolean', default: false }, 'Só mostra o que aconteceria'), queryParam('format', { type: 'string', enum: ['vcf', 'csv'] }, 'Opcional: o padrão vem do Content-Type ou do conteúdo')],
        requestBody: { required: true, content: { 'text/vcard': { schema: { type: 'string' } }, 'text/csv': { schema: { type: 'string' } }, 'application/octet-stream': { schema: { type: 'string' } } } },
        responses: {
          200: { description: 'Prévia (dryRun)', content: json(ref('ImportReport')) },
          201: { description: 'Importado', content: json(ref('ImportReport')) },
          413: error('Arquivo maior que 2 MB ou mais de 5000 contatos'),
          415: error('Content-Type não aceito'),
          422: error('Nada para importar'),
        },
      },
    },
  },
};
