import type { DataBundle } from './types';

export const data: DataBundle = {
  spaces: [
    {
      id: 'space-personal',
      name: 'Pessoal',
      accent: '#d7ff64',
      description: 'Rotina, moradia, saúde, reservas e vida pessoal.',
    },
    {
      id: 'space-business',
      name: 'Negocios',
      accent: '#6ae2ff',
      description: 'Operação, clientes, cartões PJ e caixa do negócio.',
    },
  ],
  accounts: [
    {
      id: 'acc-personal',
      spaceId: 'space-personal',
      name: 'Conta pessoal',
      institution: 'Preencha depois',
      type: 'corrente',
      balance: 0,
      available: 0,
    },
    {
      id: 'acc-business',
      spaceId: 'space-business',
      name: 'Conta negócios',
      institution: 'Preencha depois',
      type: 'corrente',
      balance: 0,
      available: 0,
    },
  ],
  transactions: [],
  bills: [],
  debts: [],
  investments: [],
  documents: [],
  documentAssets: [],
  alerts: [],
  inbox: [],
  messages: [
    {
      id: 'msg-1',
      role: 'assistant',
      content:
        'Base zerada para você começar do seu jeito. Pode criar lançamentos, subir documentos e importar arquivos quando quiser.',
    },
  ],
};
