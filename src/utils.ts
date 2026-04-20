import type {
  Account,
  Bill,
  DataBundle,
  Debt,
  DocumentItem,
  FinancialState,
  Transaction,
} from './types';

export const formatCurrency = (value: number) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(value);

export const formatCompact = (value: number) =>
  new Intl.NumberFormat('pt-BR', {
    notation: 'compact',
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 1,
  }).format(value);

export const formatPercent = (value: number) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value / 100);

export const stateLabel: Record<FinancialState, string> = {
  pendente: 'Pendente',
  confirmado: 'Confirmado',
  conciliado: 'Conciliado',
  vencido: 'Vencido',
  arquivado: 'Arquivado',
  revisao_necessaria: 'Revisão necessária',
};

export const sumAccounts = (accounts: Account[]) =>
  accounts.reduce((total, account) => total + account.balance, 0);

export const sumBills = (bills: Bill[]) =>
  bills.reduce((total, bill) => total + bill.amount, 0);

export const sumDebts = (debts: Debt[]) =>
  debts.reduce((total, debt) => total + debt.balance, 0);

export const sumInvestments = (investments: DataBundle['investments']) =>
  investments.reduce((total, item) => total + item.amount, 0);

export const sumTransactionsByKind = (transactions: Transaction[], kind: Transaction['kind']) =>
  transactions.filter((item) => item.kind === kind).reduce((total, item) => total + item.amount, 0);

export const countReviewItems = (dataBundle: DataBundle) => {
  const documentsInReview = dataBundle.documents.filter(
    (item) => item.status === 'revisao_necessaria',
  ).length;

  const stateful = [...dataBundle.transactions, ...dataBundle.bills];
  const inboxInReview = dataBundle.inbox.filter((item) => item.status === 'revisao_necessaria').length;

  return stateful.filter((item) => item.state === 'revisao_necessaria').length + documentsInReview + inboxInReview;
};

export const getDocumentCoverage = (documents: DocumentItem[]) =>
  documents.filter((item) => item.status === 'conciliado' || item.status === 'arquivado').length /
  documents.length;
