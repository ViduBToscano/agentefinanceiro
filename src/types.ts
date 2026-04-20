export type WorkspaceType = 'Pessoal' | 'Negocios';

export type FinancialState =
  | 'pendente'
  | 'confirmado'
  | 'conciliado'
  | 'vencido'
  | 'arquivado'
  | 'revisao_necessaria';

export type TransactionKind =
  | 'receita'
  | 'despesa'
  | 'transferencia'
  | 'credito'
  | 'debito'
  | 'investimento';

export interface FinancialSpace {
  id: string;
  name: WorkspaceType;
  accent: string;
  description: string;
}

export interface Account {
  id: string;
  spaceId: string;
  name: string;
  institution: string;
  type: 'corrente' | 'cartao' | 'reserva' | 'investimento';
  balance: number;
  available: number;
  limit?: number;
}

export interface Transaction {
  id: string;
  spaceId: string;
  accountId: string;
  counterparty: string;
  kind: TransactionKind;
  category: string;
  amount: number;
  date: string;
  state: FinancialState;
  notes?: string;
  relatedDocumentIds?: string[];
}

export interface Bill {
  id: string;
  spaceId: string;
  title: string;
  amount: number;
  dueDate: string;
  recurrence: string;
  state: FinancialState;
  source: 'boleto' | 'fatura' | 'contrato' | 'manual';
}

export interface Debt {
  id: string;
  spaceId: string;
  lender: string;
  title: string;
  balance: number;
  monthlyPayment: number;
  rate: string;
  nextDueDate: string;
  state: FinancialState;
}

export interface Investment {
  id: string;
  spaceId: string;
  name: string;
  institution: string;
  allocation: string;
  amount: number;
  returnYtd: number;
  risk: 'baixo' | 'medio' | 'alto';
}

export interface DocumentItem {
  id: string;
  spaceId: string;
  title: string;
  type: 'fatura' | 'boleto' | 'contrato' | 'comprovante' | 'declaracao';
  status: FinancialState;
  source: 'upload' | 'email' | 'ocr' | 'importacao';
  amount?: number;
  date: string;
  tags: string[];
  summary: string;
  assetId?: string;
  originFileName?: string;
}

export interface DocumentAsset {
  id: string;
  documentId?: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  dataUrl: string;
  textContent?: string;
}

export interface Alert {
  id: string;
  title: string;
  description: string;
  priority: 'alta' | 'media' | 'baixa';
  spaceId?: string;
}

export interface InboxItem {
  id: string;
  spaceId: string;
  title: string;
  channel: 'email' | 'upload' | 'csv' | 'ofx' | 'chat';
  receivedAt: string;
  status: FinancialState;
  extracted?: string;
}

export interface AgentMessage {
  id: string;
  role: 'assistant' | 'user';
  content: string;
}

export interface DataBundle {
  spaces: FinancialSpace[];
  accounts: Account[];
  transactions: Transaction[];
  bills: Bill[];
  debts: Debt[];
  investments: Investment[];
  documents: DocumentItem[];
  documentAssets: DocumentAsset[];
  alerts: Alert[];
  inbox: InboxItem[];
  messages: AgentMessage[];
}
