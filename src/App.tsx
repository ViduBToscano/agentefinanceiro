import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  Archive,
  ArrowRightLeft,
  BanknoteArrowDown,
  BanknoteArrowUp,
  Building2,
  CheckCheck,
  Download,
  FilePlus2,
  FileSpreadsheet,
  Files,
  FolderOpen,
  Inbox,
  Landmark,
  LayoutDashboard,
  Link2,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  RotateCcw,
  UploadCloud,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { data } from './data';
import {
  detectDocumentType,
  parseCsvTransactions,
  parseOfxTransactions,
  readFileAsDataUrl,
  readFileAsText,
} from './importers';
import {
  clearPersistedAppState,
  loadPersistedAppState,
  savePersistedAppState,
} from './storage';
import type {
  Account,
  AgentMessage,
  Bill,
  DataBundle,
  Debt,
  DocumentAsset,
  DocumentItem,
  FinancialSpace,
  FinancialState,
  InboxItem,
  Investment,
  Transaction,
  TransactionKind,
} from './types';
import {
  countReviewItems,
  formatCurrency,
  formatPercent,
  stateLabel,
  sumAccounts,
  sumDebts,
  sumInvestments,
} from './utils';

type ScopeMode = 'all' | FinancialSpace['name'];
type ViewMode = 'overview' | 'transactions' | 'accounts' | 'documents';
type DrawerMode = null | 'upload' | 'import' | 'transaction';

interface ReviewItem {
  id: string;
  title: string;
  subtitle: string;
  type: 'transaction' | 'bill' | 'document';
  spaceId: string;
}

interface IntakeDraft {
  spaceId: string;
  accountId: string;
  docType: DocumentItem['type'];
  summary: string;
  importChannel: 'csv' | 'ofx';
}

interface TransactionDraft {
  spaceId: string;
  accountId: string;
  counterparty: string;
  category: string;
  amount: string;
  date: string;
  kind: Extract<TransactionKind, 'receita' | 'despesa' | 'debito' | 'credito'>;
}

const viewLabels: Record<ViewMode, string> = {
  overview: 'Visão geral',
  transactions: 'Transações',
  accounts: 'Contas & dívidas',
  documents: 'Documentos',
};

const viewDescriptions: Record<ViewMode, string> = {
  overview: 'Resumo diário com fluxo, patrimônio, prioridades e revisão.',
  transactions: 'Operação diária com lançamentos, vencimentos e histórico pesquisável.',
  accounts: 'Leitura consolidada de contas, dívidas, serviço mensal e carteira.',
  documents: 'Inbox financeiro para subir, importar, revisar e arquivar arquivos.',
};

const viewIcons: Record<ViewMode, LucideIcon> = {
  overview: LayoutDashboard,
  transactions: ArrowRightLeft,
  accounts: Landmark,
  documents: FolderOpen,
};

const sourceChannels: Array<{ label: string; icon: LucideIcon }> = [
  { label: 'Upload manual', icon: UploadCloud },
  { label: 'Importação CSV', icon: FileSpreadsheet },
  { label: 'Importação OFX', icon: FileSpreadsheet },
  { label: 'Anexo por email', icon: Inbox },
  { label: 'Criação via chat', icon: Sparkles },
];

const chartLabels = ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4'];

const searchBySpace = <T extends { spaceId: string }>(
  items: T[],
  scope: ScopeMode,
  spaces: FinancialSpace[],
) => {
  if (scope === 'all') return items;
  const targetSpace = spaces.find((space) => space.name === scope);
  return targetSpace ? items.filter((item) => item.spaceId === targetSpace.id) : items;
};

const getSpaceName = (spaces: FinancialSpace[], spaceId: string) =>
  spaces.find((space) => space.id === spaceId)?.name ?? 'Consolidado';

const getCurrentDate = () => new Date().toISOString().slice(0, 10);

const getNowLabel = () =>
  new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

const getSignedAmount = (kind: TransactionDraft['kind'], amount: number) => {
  if (kind === 'receita' || kind === 'credito') return Math.abs(amount);
  return -Math.abs(amount);
};

const getHealthLabel = (reviewCount: number, dueThisWeek: number) => {
  if (reviewCount >= 4) return 'Atenção imediata';
  if (dueThisWeek > 7000) return 'Semana carregada';
  return 'Operação estável';
};

const getStateTone = (state: FinancialState) => {
  if (state === 'revisao_necessaria' || state === 'vencido') return 'danger';
  if (state === 'pendente') return 'warning';
  if (state === 'confirmado') return 'info';
  return 'success';
};

const getInitialState = () =>
  loadPersistedAppState() ?? {
    appData: data,
    messages: data.messages,
    lastAction: 'Base pronta para revisar, subir documentos e lançar movimentações.',
  };

const formatFileSize = (size: number) => {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const normalizeLooseText = (value: string) =>
  value
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const getDaysBetween = (left: string, right: string) => {
  const leftDate = new Date(left);
  const rightDate = new Date(right);
  const difference = Math.abs(leftDate.getTime() - rightDate.getTime());
  return Math.floor(difference / (1000 * 60 * 60 * 24));
};

const findBestDocumentMatch = (
  transaction: Transaction,
  documents: DocumentItem[],
): DocumentItem | null => {
  let bestMatch: DocumentItem | null = null;
  let bestScore = 0;

  documents.forEach((document) => {
    if (document.spaceId !== transaction.spaceId || document.status === 'arquivado') return;

    let score = 0;
    const transactionText = normalizeLooseText(`${transaction.counterparty} ${transaction.category}`);
    const documentText = normalizeLooseText(
      `${document.title} ${document.summary} ${document.tags.join(' ')}`,
    );

    if (typeof document.amount === 'number' && Math.abs(Math.abs(transaction.amount) - document.amount) <= 1) {
      score += 5;
    }

    if (documentText.includes(normalizeLooseText(transaction.counterparty))) {
      score += 3;
    }

    if (documentText.includes(normalizeLooseText(transaction.category)) || transactionText.includes(documentText)) {
      score += 2;
    }

    if (getDaysBetween(transaction.date, document.date) <= 7) {
      score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = document;
    }
  });

  return bestScore >= 4 ? bestMatch : null;
};

const findBestTransactionMatch = (
  document: DocumentItem,
  transactions: Transaction[],
): Transaction | null => {
  let bestMatch: Transaction | null = null;
  let bestScore = 0;

  transactions.forEach((transaction) => {
    if (transaction.spaceId !== document.spaceId || transaction.state === 'arquivado') return;

    let score = 0;
    const documentText = normalizeLooseText(
      `${document.title} ${document.summary} ${document.tags.join(' ')}`,
    );
    const transactionText = normalizeLooseText(`${transaction.counterparty} ${transaction.category}`);

    if (typeof document.amount === 'number' && Math.abs(Math.abs(transaction.amount) - document.amount) <= 1) {
      score += 5;
    }

    if (documentText.includes(normalizeLooseText(transaction.counterparty))) {
      score += 3;
    }

    if (documentText.includes(normalizeLooseText(transaction.category)) || transactionText.includes(documentText)) {
      score += 2;
    }

    if (getDaysBetween(transaction.date, document.date) <= 7) {
      score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = transaction;
    }
  });

  return bestScore >= 4 ? bestMatch : null;
};

const appendUnique = (items: string[] | undefined, value: string) =>
  Array.from(new Set([...(items ?? []), value]));

const App = () => {
  const initialState = useMemo(getInitialState, []);
  const [appData, setAppData] = useState<DataBundle>(initialState.appData);
  const [scope, setScope] = useState<ScopeMode>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('overview');
  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);
  const [messages, setMessages] = useState<AgentMessage[]>(initialState.messages);
  const [assistantDraft, setAssistantDraft] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [lastAction, setLastAction] = useState(initialState.lastAction);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [intakeDraft, setIntakeDraft] = useState<IntakeDraft>({
    spaceId: data.spaces[0].id,
    accountId: data.accounts[0].id,
    docType: 'boleto',
    summary: '',
    importChannel: 'csv',
  });
  const [transactionDraft, setTransactionDraft] = useState<TransactionDraft>({
    spaceId: data.spaces[0].id,
    accountId: data.accounts[0].id,
    counterparty: '',
    category: '',
    amount: '',
    date: getCurrentDate(),
    kind: 'despesa',
  });

  const deferredSearch = useDeferredValue(searchInput.trim().toLowerCase());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    savePersistedAppState({
      appData: {
        ...appData,
        messages,
      },
      messages,
      lastAction,
    });
  }, [appData, lastAction, messages]);

  const scoped = useMemo(() => {
    const spaces = appData.spaces;

    return {
      spaces,
      accounts: searchBySpace(appData.accounts, scope, spaces),
      transactions: searchBySpace(appData.transactions, scope, spaces),
      bills: searchBySpace(appData.bills, scope, spaces),
      debts: searchBySpace(appData.debts, scope, spaces),
      investments: searchBySpace(appData.investments, scope, spaces),
      documents: searchBySpace(appData.documents, scope, spaces),
      alerts:
        scope === 'all'
          ? appData.alerts
          : appData.alerts.filter((alert) => !alert.spaceId || getSpaceName(spaces, alert.spaceId) === scope),
      inbox:
        scope === 'all'
          ? appData.inbox
          : searchBySpace(appData.inbox, scope, spaces),
    };
  }, [appData, scope]);

  const accountsForSelectedSpace = useMemo(() => {
    const accounts = appData.accounts.filter((item) => item.spaceId === transactionDraft.spaceId);
    return accounts.length ? accounts : appData.accounts;
  }, [appData.accounts, transactionDraft.spaceId]);

  const searchedTransactions = useMemo(() => {
    if (!deferredSearch) return scoped.transactions;
    return scoped.transactions.filter((item) =>
      `${item.counterparty} ${item.category} ${item.notes ?? ''}`.toLowerCase().includes(deferredSearch),
    );
  }, [deferredSearch, scoped.transactions]);

  const searchedDocuments = useMemo(() => {
    if (!deferredSearch) return scoped.documents;
    return scoped.documents.filter((item) =>
      `${item.title} ${item.originFileName ?? ''} ${item.summary} ${item.tags.join(' ')}`
        .toLowerCase()
        .includes(deferredSearch),
    );
  }, [deferredSearch, scoped.documents]);

  const searchedInbox = useMemo(() => {
    if (!deferredSearch) return scoped.inbox;
    return scoped.inbox.filter((item) =>
      `${item.title} ${item.extracted ?? ''} ${item.channel}`.toLowerCase().includes(deferredSearch),
    );
  }, [deferredSearch, scoped.inbox]);

  const searchedAccounts = useMemo(() => {
    if (!deferredSearch) return scoped.accounts;
    return scoped.accounts.filter((item) =>
      `${item.name} ${item.institution} ${item.type}`.toLowerCase().includes(deferredSearch),
    );
  }, [deferredSearch, scoped.accounts]);

  const searchedDebts = useMemo(() => {
    if (!deferredSearch) return scoped.debts;
    return scoped.debts.filter((item) =>
      `${item.title} ${item.lender} ${item.rate}`.toLowerCase().includes(deferredSearch),
    );
  }, [deferredSearch, scoped.debts]);

  const searchedBills = useMemo(() => {
    if (!deferredSearch) return scoped.bills;
    return scoped.bills.filter((item) =>
      `${item.title} ${item.source} ${item.recurrence}`.toLowerCase().includes(deferredSearch),
    );
  }, [deferredSearch, scoped.bills]);

  const searchedInvestments = useMemo(() => {
    if (!deferredSearch) return scoped.investments;
    return scoped.investments.filter((item) =>
      `${item.name} ${item.institution} ${item.allocation}`.toLowerCase().includes(deferredSearch),
    );
  }, [deferredSearch, scoped.investments]);

  const reviewItems = useMemo<ReviewItem[]>(() => {
    const transactions = scoped.transactions
      .filter((item) => item.state === 'revisao_necessaria')
      .map((item) => ({
        id: item.id,
        title: item.counterparty,
        subtitle: `${item.category} • ${formatCurrency(item.amount)}`,
        type: 'transaction' as const,
        spaceId: item.spaceId,
      }));

    const bills = scoped.bills
      .filter((item) => item.state === 'revisao_necessaria')
      .map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: `Vence em ${item.dueDate} • ${formatCurrency(item.amount)}`,
        type: 'bill' as const,
        spaceId: item.spaceId,
      }));

    const documents = scoped.documents
      .filter((item) => item.status === 'revisao_necessaria')
      .map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.summary,
        type: 'document' as const,
        spaceId: item.spaceId,
      }));

    return [...transactions, ...bills, ...documents];
  }, [scoped.bills, scoped.documents, scoped.transactions]);

  const balance = sumAccounts(scoped.accounts);
  const liabilities = sumDebts(scoped.debts);
  const investmentTotal = sumInvestments(scoped.investments);
  const reviewCount = countReviewItems({
    ...appData,
    ...scoped,
    messages,
  } as DataBundle);

  const monthlyIncome = scoped.transactions
    .filter((item) => item.amount > 0)
    .reduce((sum, item) => sum + item.amount, 0);
  const monthlyExpenses = scoped.transactions
    .filter((item) => item.amount < 0)
    .reduce((sum, item) => sum + Math.abs(item.amount), 0);
  const dueThisWeek = scoped.bills
    .slice()
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate))
    .slice(0, 3)
    .reduce((sum, item) => sum + item.amount, 0);
  const netWorth = balance + investmentTotal - liabilities;
  const debtService = scoped.debts.reduce((sum, item) => sum + item.monthlyPayment, 0);
  const documentsInReview = scoped.documents.filter((item) => item.status === 'revisao_necessaria').length;
  const archivedDocuments = scoped.documents.filter((item) => item.status === 'arquivado').length;
  const importedTransactionsCount = scoped.transactions.filter((item) =>
    item.notes?.startsWith('Importado de '),
  ).length;
  const latestDocumentAsset = useMemo<DocumentAsset | null>(() => {
    if (!appData.documentAssets.length) return null;
    return [...appData.documentAssets].sort((left, right) => right.uploadedAt.localeCompare(left.uploadedAt))[0];
  }, [appData.documentAssets]);
  const latestAssetDocument = latestDocumentAsset
    ? appData.documents.find((item) => item.id === latestDocumentAsset.documentId) ?? null
    : null;

  const weeklyFlow = useMemo(() => {
    const buckets = chartLabels.map((label) => ({ label, income: 0, expense: 0 }));

    scoped.transactions.forEach((item) => {
      const day = Number(item.date.split('-')[2] ?? '1');
      const index = Math.min(3, Math.floor((day - 1) / 7));

      if (item.amount >= 0) {
        buckets[index].income += item.amount;
      } else {
        buckets[index].expense += Math.abs(item.amount);
      }
    });

    return buckets;
  }, [scoped.transactions]);

  const maxWeeklyFlow = Math.max(
    1,
    ...weeklyFlow.flatMap((item) => [item.income, item.expense]),
  );

  const categoryBreakdown = useMemo(() => {
    const grouped = scoped.transactions.reduce<Record<string, number>>((acc, item) => {
      if (item.amount >= 0) return acc;
      acc[item.category] = (acc[item.category] ?? 0) + Math.abs(item.amount);
      return acc;
    }, {});

    return Object.entries(grouped)
      .map(([name, amount]) => ({ name, amount }))
      .sort((left, right) => right.amount - left.amount)
      .slice(0, 5);
  }, [scoped.transactions]);

  const portfolioMix = [
    { label: 'Caixa', value: Math.max(balance, 0), tone: 'lime' as const },
    { label: 'Investimentos', value: investmentTotal, tone: 'cyan' as const },
    { label: 'Dívidas', value: liabilities, tone: 'coral' as const },
  ];

  const scopeSummary =
    scope === 'all'
      ? 'Tudo consolidado'
      : scope === 'Pessoal'
        ? 'Somente finanças pessoais'
        : 'Somente operação do negócio';

  const healthLabel = getHealthLabel(reviewCount, dueThisWeek);
  const assistantHeadline =
    viewMode === 'documents'
      ? 'Seu inbox financeiro está com entrada, revisão e biblioteca mais claros.'
      : viewMode === 'transactions'
        ? 'Transações e vencimentos foram agrupados como operação diária.'
        : viewMode === 'accounts'
          ? 'Contas, dívida e patrimônio agora falam a mesma linguagem visual.'
          : 'A home ficou mais próxima de uma mesa de controle financeiro.';

  const openDrawer = (mode: DrawerMode) => {
    setDrawerMode(mode);
    setSelectedFiles([]);
    if (mode === 'transaction') {
      setTransactionDraft((current) => ({
        ...current,
        accountId:
          appData.accounts.find((item) => item.spaceId === current.spaceId)?.id ?? appData.accounts[0]?.id ?? '',
        date: getCurrentDate(),
      }));
    }
    if (mode === 'upload' || mode === 'import') {
      setIntakeDraft((current) => ({
        ...current,
        accountId:
          appData.accounts.find((item) => item.spaceId === current.spaceId)?.id ?? appData.accounts[0]?.id ?? '',
      }));
    }
  };

  const closeDrawer = () => {
    setDrawerMode(null);
    setSelectedFiles([]);
  };

  const handleTransactionSpaceChange = (spaceId: string) => {
    const nextAccountId =
      appData.accounts.find((item) => item.spaceId === spaceId)?.id ?? appData.accounts[0]?.id ?? '';
    setTransactionDraft((current) => ({ ...current, spaceId, accountId: nextAccountId }));
  };

  const handleIntakeSpaceChange = (spaceId: string) => {
    const nextAccountId =
      appData.accounts.find((item) => item.spaceId === spaceId)?.id ?? appData.accounts[0]?.id ?? '';
    setIntakeDraft((current) => ({ ...current, spaceId, accountId: nextAccountId }));
  };

  const handleFileSelection = (event: ChangeEvent<HTMLInputElement>) => {
    setSelectedFiles(Array.from(event.target.files ?? []));
  };

  const triggerFilePicker = () => fileInputRef.current?.click();

  const submitIntake = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedFiles.length) return;

    try {
      const processedFiles = await Promise.all(
        selectedFiles.map(async (file, index) => {
          const baseId = `${Date.now()}-${index}`;
          const dataUrl = await readFileAsDataUrl(file);
          const textContent =
            drawerMode === 'import' ||
            file.type.startsWith('text/') ||
            file.name.toLowerCase().endsWith('.csv') ||
            file.name.toLowerCase().endsWith('.ofx')
              ? await readFileAsText(file).catch(() => '')
              : undefined;

          const assetId = `asset-${baseId}`;
          const documentId = `doc-${baseId}`;
          const asset: DocumentAsset = {
            id: assetId,
            documentId,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            uploadedAt: new Date().toISOString(),
            dataUrl,
            textContent,
          };

          const importedTransactions =
            drawerMode === 'import' && textContent
              ? intakeDraft.importChannel === 'csv'
                ? parseCsvTransactions({
                    fileName: file.name,
                    content: textContent,
                    spaceId: intakeDraft.spaceId,
                    accountId: intakeDraft.accountId,
                    idSeed: baseId,
                  })
                : parseOfxTransactions({
                    fileName: file.name,
                    content: textContent,
                    spaceId: intakeDraft.spaceId,
                    accountId: intakeDraft.accountId,
                    idSeed: baseId,
                  })
              : [];

          const document: DocumentItem = {
            id: documentId,
            spaceId: intakeDraft.spaceId,
            title: file.name,
            type: drawerMode === 'import' ? 'declaracao' : intakeDraft.docType || detectDocumentType(file.name),
            status: drawerMode === 'import' ? 'confirmado' : 'revisao_necessaria',
            source: drawerMode === 'import' ? 'importacao' : 'upload',
            date: getCurrentDate(),
            tags: drawerMode === 'import' ? ['importacao', intakeDraft.importChannel] : ['novo', 'upload'],
            summary:
              drawerMode === 'import'
                ? `${importedTransactions.length} lançamento(s) extraídos de ${file.name}.`
                : intakeDraft.summary || 'Documento aguardando extração e vínculo financeiro.',
            assetId,
            originFileName: file.name,
          };

          const inboxItem: InboxItem = {
            id: `inbox-${baseId}`,
            spaceId: intakeDraft.spaceId,
            title: file.name,
            channel: drawerMode === 'import' ? intakeDraft.importChannel : 'upload',
            receivedAt: getNowLabel(),
            status:
              drawerMode === 'import' && importedTransactions.length === 0
                ? 'pendente'
                : 'revisao_necessaria',
            extracted:
              drawerMode === 'import'
                ? importedTransactions.length
                  ? `${importedTransactions.length} lançamento(s) lidos e enviados para revisão.`
                  : 'Arquivo importado, mas sem lançamentos reconhecidos automaticamente.'
                : 'Arquivo recebido e armazenado no navegador. Revisão inicial pendente.',
          };

          return { asset, document, inboxItem, importedTransactions };
        }),
      );

      setAppData((current) => ({
        ...current,
        inbox: [...processedFiles.map((item) => item.inboxItem), ...current.inbox],
        documents: [...processedFiles.map((item) => item.document), ...current.documents],
        documentAssets: [...processedFiles.map((item) => item.asset), ...current.documentAssets],
        transactions: [
          ...processedFiles.flatMap((item) => item.importedTransactions),
          ...current.transactions,
        ],
      }));

      const importedCount = processedFiles.reduce(
        (sum, item) => sum + item.importedTransactions.length,
        0,
      );

      setLastAction(
        drawerMode === 'import'
          ? `${selectedFiles.length} arquivo(s) importados com ${importedCount} lançamento(s) enviado(s) para revisão.`
          : `${selectedFiles.length} documento(s) enviado(s) para o inbox e salvos no navegador.`,
      );
      closeDrawer();
      startTransition(() => setViewMode(drawerMode === 'import' ? 'transactions' : 'documents'));
    } catch {
      setLastAction('Falha ao processar os arquivos. Tente novamente com outro documento.');
    }
  };

  const submitTransaction = (event: FormEvent) => {
    event.preventDefault();
    const parsedAmount = Number(transactionDraft.amount.replace(',', '.'));
    if (!parsedAmount || !transactionDraft.counterparty || !transactionDraft.category) return;

    const signedAmount = getSignedAmount(transactionDraft.kind, parsedAmount);

    const newTransaction: Transaction = {
      id: `trx-${Date.now()}`,
      spaceId: transactionDraft.spaceId,
      accountId: transactionDraft.accountId,
      counterparty: transactionDraft.counterparty,
      kind: transactionDraft.kind,
      category: transactionDraft.category,
      amount: signedAmount,
      date: transactionDraft.date,
      state: 'confirmado',
    };

    setAppData((current) => ({
      ...current,
      transactions: [newTransaction, ...current.transactions],
      accounts: current.accounts.map((account) =>
        account.id === transactionDraft.accountId
          ? {
              ...account,
              balance: account.balance + signedAmount,
              available: account.available + signedAmount,
            }
          : account,
      ),
    }));

    setLastAction(
      `Lançamento ${transactionDraft.counterparty} criado em ${getSpaceName(
        appData.spaces,
        transactionDraft.spaceId,
      )}.`,
    );
    setTransactionDraft((current) => ({
      ...current,
      counterparty: '',
      category: '',
      amount: '',
      date: getCurrentDate(),
    }));
    closeDrawer();
    startTransition(() => setViewMode('transactions'));
  };

  const syncInboxStatusByDocument = (
    inbox: InboxItem[],
    document: DocumentItem,
    status: FinancialState,
  ) => {
    const candidates = new Set([document.title, document.originFileName].filter(Boolean));
    return inbox.map((item) => (candidates.has(item.title) ? { ...item, status } : item));
  };

  const confirmReview = (item: ReviewItem) => {
    setAppData((current) => ({
      ...current,
      transactions:
        item.type === 'transaction'
          ? current.transactions.map((entry) =>
              entry.id === item.id ? { ...entry, state: 'confirmado' } : entry,
            )
          : current.transactions,
      bills:
        item.type === 'bill'
          ? current.bills.map((entry) =>
              entry.id === item.id ? { ...entry, state: 'confirmado' } : entry,
            )
          : current.bills,
      documents:
        item.type === 'document'
          ? current.documents.map((entry) =>
              entry.id === item.id ? { ...entry, status: 'arquivado' } : entry,
            )
          : current.documents,
    }));

    setLastAction(`${item.title} saiu da fila de revisão.`);
  };

  const ignoreTransaction = (transactionId: string) => {
    const transaction = appData.transactions.find((item) => item.id === transactionId);
    if (!transaction) return;

    setAppData((current) => ({
      ...current,
      transactions: current.transactions.map((item) =>
        item.id === transactionId
          ? {
              ...item,
              state: 'arquivado',
              notes: [item.notes, 'Marcado manualmente como ignorado/duplicado.']
                .filter(Boolean)
                .join(' '),
            }
          : item,
      ),
    }));
    setLastAction(`${transaction.counterparty} foi removido da revisão como duplicidade/ruído.`);
  };

  const archiveDocument = (documentId: string) => {
    const document = appData.documents.find((item) => item.id === documentId);
    if (!document) return;

    setAppData((current) => ({
      ...current,
      documents: current.documents.map((item) =>
        item.id === documentId ? { ...item, status: 'arquivado' } : item,
      ),
      inbox: syncInboxStatusByDocument(current.inbox, document, 'arquivado'),
    }));
    setLastAction(`${document.title} foi arquivado após revisão manual.`);
  };

  const linkTransactionToDocument = (transactionId: string, documentId: string) => {
    const transaction = appData.transactions.find((item) => item.id === transactionId);
    const document = appData.documents.find((item) => item.id === documentId);
    if (!transaction || !document) return;

    setAppData((current) => ({
      ...current,
      transactions: current.transactions.map((item) =>
        item.id === transactionId
          ? {
              ...item,
              state: 'conciliado',
              relatedDocumentIds: appendUnique(item.relatedDocumentIds, documentId),
            }
          : item,
      ),
      documents: current.documents.map((item) =>
        item.id === documentId ? { ...item, status: 'conciliado' } : item,
      ),
      inbox: syncInboxStatusByDocument(current.inbox, document, 'conciliado'),
    }));
    setLastAction(`${transaction.counterparty} foi conciliado com ${document.title}.`);
  };

  const linkDocumentToTransaction = (documentId: string, transactionId: string) => {
    linkTransactionToDocument(transactionId, documentId);
  };

  const markBillPaid = (billId: string) => {
    setAppData((current) => ({
      ...current,
      bills: current.bills.map((bill) =>
        bill.id === billId ? { ...bill, state: 'conciliado' } : bill,
      ),
    }));
    setLastAction('Conta marcada como conciliada.');
  };

  const restoreDemoData = () => {
    clearPersistedAppState();
    setAppData(data);
    setMessages(data.messages);
    setLastAction('Base restaurada para o cenário inicial de demonstração.');
    setAssistantDraft('');
    setSearchInput('');
    setSelectedFiles([]);
    setIntakeDraft({
      spaceId: data.spaces[0].id,
      accountId: data.accounts[0].id,
      docType: 'boleto',
      summary: '',
      importChannel: 'csv',
    });
    setTransactionDraft({
      spaceId: data.spaces[0].id,
      accountId: data.accounts[0].id,
      counterparty: '',
      category: '',
      amount: '',
      date: getCurrentDate(),
      kind: 'despesa',
    });
    closeDrawer();
  };

  const promptAssistant = (prompt: string) => setAssistantDraft(prompt);

  const submitAssistant = () => {
    const content = assistantDraft.trim();
    if (!content) return;

    const lower = content.toLowerCase();
    let answer = 'Posso resumir saldo, vencimentos, dívidas, documentos importados e pendências da fila de revisão.';

    if (lower.includes('saldo')) {
      answer = `Saldo monitorado agora: ${formatCurrency(balance)}. Patrimônio líquido acompanhado: ${formatCurrency(
        netWorth,
      )}.`;
    } else if (lower.includes('vencer') || lower.includes('pagar')) {
      answer = `Você tem ${formatCurrency(
        dueThisWeek,
      )} mapeados nos próximos vencimentos. A aba de transações lista tudo em ordem de data.`;
    } else if (lower.includes('document')) {
      answer = `A base tem ${scoped.documents.length} documentos no recorte atual, ${searchedInbox.length} itens no inbox e ${documentsInReview} aguardando revisão.`;
    } else if (lower.includes('divida')) {
      answer = `O saldo devedor monitorado está em ${formatCurrency(
        liabilities,
      )}, com serviço mensal de ${formatCurrency(debtService)}.`;
    }

    setMessages((current) => [
      ...current,
      { id: `msg-${current.length + 1}`, role: 'user', content },
      { id: `msg-${current.length + 2}`, role: 'assistant', content: answer },
    ]);
    setAssistantDraft('');
  };

  return (
    <div className="app-shell">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept={drawerMode === 'import' ? '.csv,.ofx' : '.pdf,.png,.jpg,.jpeg,.csv,.ofx'}
        onChange={handleFileSelection}
      />

      <aside className="sidebar">
        <div className="sidebar-top">
          <div className="brand-block">
            <div className="brand-mark">AF</div>
            <div>
              <p className="eyebrow">Atlas Financeiro</p>
              <strong>Central pessoal & operacional</strong>
            </div>
          </div>

          <div className="sidebar-focus">
            <span className="focus-dot" />
            <div>
              <strong>{healthLabel}</strong>
              <p>{scopeSummary}</p>
            </div>
          </div>
        </div>

        <nav className="nav-list">
          {(Object.keys(viewLabels) as ViewMode[]).map((item) => {
            const Icon = viewIcons[item];
            return (
            <button
              key={item}
              className={`nav-item ${item === viewMode ? 'active' : ''}`}
              onClick={() => startTransition(() => setViewMode(item))}
            >
              <div>
                <span className="nav-title">
                  <Icon size={16} strokeWidth={2} />
                  {viewLabels[item]}
                </span>
                <small>{viewDescriptions[item]}</small>
              </div>
            </button>
            );
          })}
        </nav>

        <section className="sidebar-summary">
          <p className="eyebrow">Painel rápido</p>
          <strong>{formatCurrency(balance)}</strong>
          <p>Saldo monitorado no recorte ativo</p>
          <div className="pill-row">
            <span>{reviewCount} revisões</span>
            <span>{scoped.bills.length} contas</span>
            <span>{searchedInbox.length} entradas</span>
          </div>
        </section>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div className="topbar-copy">
            <p className="eyebrow">Base financeira única</p>
            <h1>{viewLabels[viewMode]}</h1>
            <p>{viewDescriptions[viewMode]}</p>
          </div>

          <div className="topbar-actions">
            <div className="search-box">
              <Search className="search-icon" size={16} strokeWidth={2} />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Buscar contas, lançamentos, documentos..."
              />
            </div>

            <div className="toolbar-row">
              <div className="segmented">
                {(['all', 'Pessoal', 'Negocios'] as const).map((option) => (
                  <button
                    key={option}
                    className={scope === option ? 'active' : ''}
                    onClick={() => setScope(option)}
                  >
                    {option === 'all' ? 'Consolidado' : option}
                  </button>
                ))}
              </div>

              <div className="toolbar-row">
                <button className="action-button primary" onClick={() => openDrawer('upload')}>
                  <UploadCloud size={16} strokeWidth={2} />
                  Novo upload
                </button>
                <button className="action-button" onClick={() => openDrawer('import')}>
                  <FileSpreadsheet size={16} strokeWidth={2} />
                  Importar CSV/OFX
                </button>
                <button className="action-button" onClick={() => openDrawer('transaction')}>
                  <Plus size={16} strokeWidth={2} />
                  Novo lançamento
                </button>
              </div>
            </div>
          </div>
        </header>

        <div className="surface">
          <main className="main-pane">
            <section className="hero-band">
              <div className="hero-primary">
                <div className="hero-header">
                  <span className="hero-icon">
                    <WalletCards size={18} strokeWidth={2} />
                  </span>
                  <p className="eyebrow">Leitura do dia</p>
                </div>
                <strong>{formatCurrency(netWorth)}</strong>
                <p>Patrimônio líquido acompanhado entre caixa, investimentos e passivos.</p>
                <div className="pill-row hero-pills">
                  <span>Saldo {formatCurrency(balance)}</span>
                  <span>Saídas da semana {formatCurrency(dueThisWeek)}</span>
                  <span>Revisão {reviewCount} itens</span>
                </div>
              </div>

              <div className="hero-side">
                <HeroMiniCard
                  icon={ShieldCheck}
                  title="Foco imediato"
                  value={healthLabel}
                  description={reviewCount ? 'Existem itens que pedem validação humana.' : 'Sem conflitos críticos agora.'}
                />
                <HeroMiniCard
                  icon={Files}
                  title="Documentos"
                  value={`${documentsInReview} em revisão`}
                  description={`${archivedDocuments} já estão arquivados e organizados.`}
                />
                <HeroMiniCard
                  icon={Sparkles}
                  title="Ação recente"
                  value="Último evento"
                  description={lastAction}
                />
              </div>
            </section>

            {viewMode === 'overview' && (
              <>
                <section className="metric-grid">
                  <MetricCard
                    label="Saldo disponível"
                    value={formatCurrency(balance)}
                    detail="Contas e cartões no recorte atual"
                  />
                  <MetricCard
                    label="Receitas do período"
                    value={formatCurrency(monthlyIncome)}
                    detail="Entradas reconhecidas nas movimentações"
                  />
                  <MetricCard
                    label="Saídas do período"
                    value={formatCurrency(monthlyExpenses)}
                    detail="Despesas e débitos processados"
                  />
                  <MetricCard
                    label="Fila de revisão"
                    value={`${reviewCount}`}
                    detail="Conflitos, pendências e documentos novos"
                  />
                </section>

                <section className="content-grid two-col">
                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Fluxo semanal</p>
                        <h2>Entradas vs saídas</h2>
                      </div>
                      <div className="pill-row compact">
                        <span>Receitas {formatCurrency(monthlyIncome)}</span>
                        <span>Despesas {formatCurrency(monthlyExpenses)}</span>
                      </div>
                    </div>
                    <div className="bar-chart">
                      {weeklyFlow.map((item) => (
                        <article key={item.label} className="bar-stack">
                          <div className="bar-pair">
                            <span
                              className="bar income"
                              style={{ height: `${(item.income / maxWeeklyFlow) * 176}px` }}
                            />
                            <span
                              className="bar expense"
                              style={{ height: `${(item.expense / maxWeeklyFlow) * 176}px` }}
                            />
                          </div>
                          <small>{item.label}</small>
                        </article>
                      ))}
                    </div>
                  </section>

                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Composição financeira</p>
                        <h2>Caixa, investimentos e dívidas</h2>
                      </div>
                    </div>
                    <AllocationList items={portfolioMix} />
                  </section>
                </section>

                <section className="content-grid two-col">
                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Categorias</p>
                        <h2>Principais saídas</h2>
                      </div>
                    </div>
                    <CategoryList items={categoryBreakdown} />
                  </section>

                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Fila operacional</p>
                        <h2>Prioridades do dia</h2>
                      </div>
                    </div>
                    <div className="stack-list">
                      {reviewItems.length ? (
                        reviewItems.map((item) => {
                          const sourceDocument =
                            item.type === 'document'
                              ? scoped.documents.find((entry) => entry.id === item.id) ?? null
                              : null;
                          const sourceTransaction =
                            item.type === 'transaction'
                              ? scoped.transactions.find((entry) => entry.id === item.id) ?? null
                              : null;
                          const transactionMatch: Transaction | null = sourceDocument
                            ? findBestTransactionMatch(sourceDocument, scoped.transactions)
                            : null;
                          const documentMatch: DocumentItem | null = sourceTransaction
                            ? findBestDocumentMatch(sourceTransaction, scoped.documents)
                            : null;

                          return (
                            <article key={`${item.type}-${item.id}`} className="stack-card accent-card">
                              <div>
                                <StatusTag label="Revisar" tone="danger" />
                                <strong>{item.title}</strong>
                                <p>{item.subtitle}</p>
                                <small>{getSpaceName(appData.spaces, item.spaceId)}</small>
                                {documentMatch ? (
                                  <p className="match-hint">
                                    <Link2 size={14} strokeWidth={2} />
                                    Sugestão: vincular com {documentMatch.title}
                                  </p>
                                ) : null}
                                {transactionMatch ? (
                                  <p className="match-hint">
                                    <Link2 size={14} strokeWidth={2} />
                                    Sugestão: vincular com {transactionMatch.counterparty}
                                  </p>
                                ) : null}
                              </div>
                              <div className="action-cluster">
                                <button className="inline-action" onClick={() => confirmReview(item)}>
                                  <CheckCheck size={15} strokeWidth={2} />
                                  Confirmar
                                </button>
                                {item.type === 'transaction' && documentMatch ? (
                                  <button
                                    className="inline-action"
                                    onClick={() => linkTransactionToDocument(item.id, documentMatch.id)}
                                  >
                                    <Link2 size={15} strokeWidth={2} />
                                    Vincular
                                  </button>
                                ) : null}
                                {item.type === 'document' && transactionMatch ? (
                                  <button
                                    className="inline-action"
                                    onClick={() => linkDocumentToTransaction(item.id, transactionMatch.id)}
                                  >
                                    <Link2 size={15} strokeWidth={2} />
                                    Vincular
                                  </button>
                                ) : null}
                              </div>
                            </article>
                          );
                        })
                      ) : (
                        <EmptyState
                          title="Sem pendências no momento"
                          description="Quando houver conflitos, duplicidades ou documentos novos, eles aparecerão aqui."
                        />
                      )}
                    </div>
                  </section>
                </section>

                <section className="content-grid two-col">
                  <DataTable
                    title="Próximos vencimentos"
                    subtitle="Contas a pagar"
                    columns={['Conta', 'Vencimento', 'Valor', 'Status', 'Ação']}
                    rows={searchedBills.map((item) => [
                      <PrimaryCell
                        key={`${item.id}-title`}
                        title={item.title}
                        subtitle={getSpaceName(appData.spaces, item.spaceId)}
                      />,
                      item.dueDate,
                      formatCurrency(item.amount),
                      <StatusTag key={`${item.id}-state`} label={stateLabel[item.state]} tone={getStateTone(item.state)} />,
                      <button key={`${item.id}-pay`} className="inline-action" onClick={() => markBillPaid(item.id)}>
                        Marcar pago
                      </button>,
                    ])}
                  />
                  <DataTable
                    title="Investimentos"
                    subtitle="Carteira consolidada"
                    columns={['Ativo', 'Classe', 'Saldo', 'YTD']}
                    rows={searchedInvestments.map((item) => [
                      <PrimaryCell key={`${item.id}-name`} title={item.name} subtitle={item.institution} />,
                      item.allocation,
                      formatCurrency(item.amount),
                      formatPercent(item.returnYtd),
                    ])}
                  />
                </section>
              </>
            )}

            {viewMode === 'transactions' && (
              <>
                <section className="section-banner">
                  <div>
                    <p className="eyebrow">Fluxo diário</p>
                    <h2>Movimentações em contexto</h2>
                    <p>Histórico, agenda de vencimentos e ações rápidas em um espaço mais enxuto.</p>
                  </div>
                  <div className="pill-row compact">
                    <span>{searchedTransactions.length} lançamentos</span>
                    <span>{searchedBills.length} contas programadas</span>
                  </div>
                </section>

                <section className="content-grid two-col">
                  <DataTable
                    title="Últimos lançamentos"
                    subtitle="Movimentações"
                    columns={['Movimento', 'Data', 'Valor', 'Status', 'Ações']}
                    rows={searchedTransactions.map((item) => {
                      const matchedDocument = findBestDocumentMatch(item, scoped.documents);

                      return [
                        <PrimaryCell
                          key={`${item.id}-move`}
                          title={item.counterparty}
                          subtitle={item.category}
                        />,
                        item.date,
                        <AmountValue key={`${item.id}-amount`} value={item.amount} />,
                        <StatusTag key={`${item.id}-status`} label={stateLabel[item.state]} tone={getStateTone(item.state)} />,
                        <div key={`${item.id}-actions`} className="action-cluster row-actions">
                          {item.state === 'revisao_necessaria' ? (
                            <>
                              <button className="inline-action" onClick={() => confirmReview({
                                id: item.id,
                                title: item.counterparty,
                                subtitle: item.category,
                                type: 'transaction',
                                spaceId: item.spaceId,
                              })}>
                                <CheckCheck size={15} strokeWidth={2} />
                                Confirmar
                              </button>
                              {matchedDocument ? (
                                <button
                                  className="inline-action"
                                  onClick={() => linkTransactionToDocument(item.id, matchedDocument.id)}
                                >
                                  <Link2 size={15} strokeWidth={2} />
                                  Vincular doc
                                </button>
                              ) : null}
                              <button className="inline-action" onClick={() => ignoreTransaction(item.id)}>
                                <Archive size={15} strokeWidth={2} />
                                Ignorar
                              </button>
                            </>
                          ) : item.relatedDocumentIds?.length ? (
                            <small>{item.relatedDocumentIds.length} documento(s)</small>
                          ) : (
                            <small>Sem ação</small>
                          )}
                        </div>,
                      ];
                    })}
                  />

                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Agenda financeira</p>
                        <h2>Contas programadas</h2>
                      </div>
                    </div>
                    <div className="stack-list">
                      {searchedBills.map((item) => (
                        <article key={item.id} className="stack-card">
                          <div>
                            <strong>{item.title}</strong>
                            <p>{item.source} • {getSpaceName(appData.spaces, item.spaceId)}</p>
                          </div>
                          <div className="stack-meta">
                            <strong>{formatCurrency(item.amount)}</strong>
                            <small>{item.dueDate}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                </section>
              </>
            )}

            {viewMode === 'accounts' && (
              <>
                <section className="section-banner">
                  <div>
                    <p className="eyebrow">Base patrimonial</p>
                    <h2>Contas, dívida e serviço mensal</h2>
                    <p>Os números principais agora aparecem antes das listas detalhadas.</p>
                  </div>
                  <div className="pill-row compact">
                    <span>{searchedAccounts.length} contas</span>
                    <span>{searchedDebts.length} dívidas</span>
                    <span>{searchedInvestments.length} posições</span>
                  </div>
                </section>

                <section className="metric-grid small-gap">
                  <MetricCard label="Saldo em caixa" value={formatCurrency(balance)} detail="Disponibilidade total acompanhada" />
                  <MetricCard label="Dívidas abertas" value={formatCurrency(liabilities)} detail="Saldo devedor consolidado" />
                  <MetricCard label="Parcela mensal" value={formatCurrency(debtService)} detail="Serviço atual da dívida" />
                  <MetricCard label="Investido" value={formatCurrency(investmentTotal)} detail="Carteira financeira atual" />
                </section>

                <section className="content-grid two-col">
                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Contas</p>
                        <h2>Disponibilidade por instituição</h2>
                      </div>
                    </div>
                    <div className="stack-list">
                      {searchedAccounts.map((item) => (
                        <article key={item.id} className="stack-card">
                          <div>
                            <strong>{item.name}</strong>
                            <p>{item.institution} • {item.type}</p>
                          </div>
                          <div className="stack-meta">
                            <strong>{formatCurrency(item.balance)}</strong>
                            <small>Disponível {formatCurrency(item.available)}</small>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>

                  <DataTable
                    title="Dívidas"
                    subtitle="Saldo devedor"
                    columns={['Operação', 'Credor', 'Saldo', 'Parcela', 'Status']}
                    rows={searchedDebts.map((item) => [
                      <PrimaryCell key={`${item.id}-title`} title={item.title} subtitle={item.nextDueDate} />,
                      item.lender,
                      formatCurrency(item.balance),
                      formatCurrency(item.monthlyPayment),
                      <StatusTag key={`${item.id}-status`} label={stateLabel[item.state]} tone={getStateTone(item.state)} />,
                    ])}
                  />
                </section>
              </>
            )}

            {viewMode === 'documents' && (
              <>
                <section className="section-banner">
                  <div>
                    <p className="eyebrow">Inbox financeiro</p>
                    <h2>Entrada, processamento e biblioteca</h2>
                    <p>A leitura foi organizada em três momentos: subir, revisar e guardar.</p>
                  </div>
                  <div className="pill-row compact">
                    <span>{searchedInbox.length} no inbox</span>
                    <span>{documentsInReview} em revisão</span>
                    <span>{archivedDocuments} arquivados</span>
                  </div>
                </section>

                <section className="content-grid two-col">
                  <section className="panel dropzone-panel">
                    <div className="dropzone" onClick={() => openDrawer('upload')}>
                      <span className="dropzone-icon">
                        <UploadCloud size={24} strokeWidth={2} />
                      </span>
                      <strong>Arraste ou selecione arquivos</strong>
                      <p>PDF, imagem, CSV e OFX. A entrada agora fica claramente separada da biblioteca.</p>
                      <button className="action-button primary">
                        <FilePlus2 size={16} strokeWidth={2} />
                        Abrir entrada
                      </button>
                    </div>
                  </section>

                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Canais</p>
                        <h2>Portas de entrada</h2>
                      </div>
                    </div>
                    <div className="source-grid">
                      {sourceChannels.map(({ label, icon: Icon }) => (
                        <article key={label} className="source-card">
                          <div className="source-icon">
                            <Icon size={18} strokeWidth={2} />
                          </div>
                          <strong>{label}</strong>
                          <p>Todos convergem para a mesma fila de triagem.</p>
                        </article>
                      ))}
                    </div>
                  </section>
                </section>

                <section className="content-grid two-col">
                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Persistência local</p>
                        <h2>Último arquivo salvo</h2>
                      </div>
                    </div>
                    {latestDocumentAsset ? (
                      <div className="asset-card">
                        {latestDocumentAsset.mimeType.startsWith('image/') ? (
                          <img
                            className="asset-preview"
                            src={latestDocumentAsset.dataUrl}
                            alt={latestDocumentAsset.fileName}
                          />
                        ) : (
                          <div className="asset-placeholder">
                            <Files size={24} strokeWidth={2} />
                          </div>
                        )}
                        <div className="asset-meta">
                          <strong>{latestDocumentAsset.fileName}</strong>
                          <p>
                            {formatFileSize(latestDocumentAsset.size)} •{' '}
                            {latestAssetDocument?.title ?? 'Documento associado'}
                          </p>
                          <a
                            className="action-button"
                            href={latestDocumentAsset.dataUrl}
                            download={latestDocumentAsset.fileName}
                          >
                            <Download size={16} strokeWidth={2} />
                            Baixar arquivo
                          </a>
                        </div>
                      </div>
                    ) : (
                      <EmptyState
                        title="Nenhum arquivo salvo ainda"
                        description="Depois do primeiro upload real, o último arquivo fica acessível aqui."
                      />
                    )}
                  </section>

                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Importação real</p>
                        <h2>Resumo da fase 2</h2>
                      </div>
                    </div>
                    <div className="stack-list">
                      <article className="stack-card">
                        <div>
                          <strong>Dados salvos no navegador</strong>
                          <p>Uploads, documentos e ajustes continuam depois do refresh.</p>
                        </div>
                        <div className="stack-meta">
                          <strong>{appData.documentAssets.length}</strong>
                          <small>arquivos persistidos</small>
                        </div>
                      </article>
                      <article className="stack-card">
                        <div>
                          <strong>Importações processadas</strong>
                          <p>CSV e OFX criam lançamentos reais para revisão.</p>
                        </div>
                        <div className="stack-meta">
                          <strong>{importedTransactionsCount}</strong>
                          <small>lançamentos importados</small>
                        </div>
                      </article>
                      <button className="action-button" onClick={restoreDemoData}>
                        <RotateCcw size={16} strokeWidth={2} />
                        Restaurar dados de demo
                      </button>
                    </div>
                  </section>
                </section>

                <section className="content-grid two-col">
                  <section className="panel">
                    <div className="panel-head">
                      <div>
                        <p className="eyebrow">Mesa de revisão</p>
                        <h2>Vínculos sugeridos</h2>
                      </div>
                    </div>
                    <div className="stack-list">
                      {reviewItems.length ? (
                        reviewItems.slice(0, 5).map((item) => {
                          const document =
                            item.type === 'document'
                              ? scoped.documents.find((entry) => entry.id === item.id) ?? null
                              : null;
                          const transaction =
                            item.type === 'transaction'
                              ? scoped.transactions.find((entry) => entry.id === item.id) ?? null
                              : null;
                          const transactionMatch: Transaction | null = document
                            ? findBestTransactionMatch(document, scoped.transactions)
                            : null;
                          const documentMatch: DocumentItem | null = transaction
                            ? findBestDocumentMatch(transaction, scoped.documents)
                            : null;

                          return (
                            <article key={`review-desk-${item.type}-${item.id}`} className="stack-card">
                              <div>
                                <strong>{item.title}</strong>
                                <p>{item.subtitle}</p>
                                {transactionMatch ? (
                                  <p className="match-hint">
                                    <Link2 size={14} strokeWidth={2} />
                                    Melhor match: {transactionMatch.counterparty}
                                  </p>
                                ) : null}
                                {documentMatch ? (
                                  <p className="match-hint">
                                    <Link2 size={14} strokeWidth={2} />
                                    Melhor match: {documentMatch.title}
                                  </p>
                                ) : null}
                              </div>
                              <div className="action-cluster">
                                {document && transactionMatch ? (
                                  <button
                                    className="inline-action"
                                    onClick={() => linkDocumentToTransaction(document.id, transactionMatch.id)}
                                  >
                                    <Link2 size={15} strokeWidth={2} />
                                    Vincular
                                  </button>
                                ) : null}
                                {transaction && documentMatch ? (
                                  <button
                                    className="inline-action"
                                    onClick={() => linkTransactionToDocument(transaction.id, documentMatch.id)}
                                  >
                                    <Link2 size={15} strokeWidth={2} />
                                    Vincular
                                  </button>
                                ) : null}
                                <button className="inline-action" onClick={() => confirmReview(item)}>
                                  <CheckCheck size={15} strokeWidth={2} />
                                  Confirmar
                                </button>
                              </div>
                            </article>
                          );
                        })
                      ) : (
                        <EmptyState
                          title="Nenhum item exigindo vínculo"
                          description="Os próximos uploads e importações vão aparecer aqui com sugestão automática."
                        />
                      )}
                    </div>
                  </section>

                  <DataTable
                    title="Inbox"
                    subtitle="Itens recebidos"
                    columns={['Arquivo', 'Canal', 'Recebido', 'Status']}
                    rows={searchedInbox.map((item) => [
                      <PrimaryCell key={`${item.id}-file`} title={item.title} subtitle={item.extracted ?? 'Sem extração ainda'} />,
                      item.channel.toUpperCase(),
                      item.receivedAt,
                      <StatusTag key={`${item.id}-status`} label={stateLabel[item.status]} tone={getStateTone(item.status)} />,
                    ])}
                  />
                  <DataTable
                    title="Biblioteca"
                    subtitle="Documentos estruturados"
                    columns={['Documento', 'Tipo', 'Data', 'Status', 'Ações']}
                    rows={searchedDocuments.map((item) => {
                      const matchedTransaction = findBestTransactionMatch(item, scoped.transactions);
                      const linkedAsset = item.assetId
                        ? appData.documentAssets.find((asset) => asset.id === item.assetId) ?? null
                        : null;

                      return [
                        <PrimaryCell key={`${item.id}-doc`} title={item.title} subtitle={item.summary} />,
                        item.type,
                        item.date,
                        <StatusTag key={`${item.id}-status`} label={stateLabel[item.status]} tone={getStateTone(item.status)} />,
                        <div key={`${item.id}-actions`} className="action-cluster row-actions">
                          {linkedAsset ? (
                            <a
                              className="inline-action"
                              href={linkedAsset.dataUrl}
                              download={linkedAsset.fileName}
                            >
                              <Download size={15} strokeWidth={2} />
                              Baixar
                            </a>
                          ) : null}
                          {item.status === 'revisao_necessaria' && matchedTransaction ? (
                            <button
                              className="inline-action"
                              onClick={() => linkDocumentToTransaction(item.id, matchedTransaction.id)}
                            >
                              <Link2 size={15} strokeWidth={2} />
                              Vincular
                            </button>
                          ) : null}
                          {item.status === 'revisao_necessaria' ? (
                            <button className="inline-action" onClick={() => archiveDocument(item.id)}>
                              <Archive size={15} strokeWidth={2} />
                              Arquivar
                            </button>
                          ) : null}
                        </div>,
                      ];
                    })}
                  />
                </section>
              </>
            )}
          </main>

          <aside className="assistant-pane">
            <section className="panel assistant-panel">
              <div className="panel-head">
                <div>
                  <p className="eyebrow">Copiloto</p>
                  <h2 className="heading-with-icon">
                    <Sparkles size={18} strokeWidth={2} />
                    Assistente contextual
                  </h2>
                </div>
              </div>
              <p className="assistant-lead">{assistantHeadline}</p>
              <div className="assistant-banner">
                <strong>Última ação</strong>
                <p>{lastAction}</p>
              </div>

              <div className="assistant-shortcuts">
                <button className="shortcut-button" onClick={() => openDrawer('upload')}>
                  <UploadCloud size={16} strokeWidth={2} />
                  Abrir upload
                </button>
                <button className="shortcut-button" onClick={() => openDrawer('transaction')}>
                  <Plus size={16} strokeWidth={2} />
                  Novo lançamento
                </button>
                <button className="shortcut-button" onClick={() => startTransition(() => setViewMode('documents'))}>
                  <Inbox size={16} strokeWidth={2} />
                  Ver inbox
                </button>
              </div>

              <div className="chat-thread">
                {messages.slice(-4).map((message) => (
                  <article key={message.id} className={`chat-bubble ${message.role}`}>
                    <span>{message.role === 'assistant' ? 'Atlas' : 'Você'}</span>
                    <p>{message.content}</p>
                  </article>
                ))}
              </div>

              <div className="chat-composer">
                <input
                  value={assistantDraft}
                  onChange={(event) => setAssistantDraft(event.target.value)}
                  placeholder="Pergunte sobre saldo, dívidas ou documentos"
                />
                <button onClick={submitAssistant}>Enviar</button>
              </div>

              <div className="assistant-shortcuts">
                {[
                  'Qual meu saldo agora?',
                  'O que vence esta semana?',
                  'Mostre meus documentos',
                ].map((prompt) => (
                <button key={prompt} className="shortcut-button" onClick={() => promptAssistant(prompt)}>
                    <Sparkles size={16} strokeWidth={2} />
                    {prompt}
                  </button>
                ))}
              </div>
            </section>
          </aside>
        </div>
      </section>

      {drawerMode ? (
        <div className="drawer-backdrop" onClick={closeDrawer}>
          <section className="drawer" onClick={(event) => event.stopPropagation()}>
            <div className="drawer-head">
              <div>
                <p className="eyebrow">Ação rápida</p>
                <h2>
                  {drawerMode === 'transaction'
                    ? 'Novo lançamento'
                    : drawerMode === 'import'
                      ? 'Importar CSV/OFX'
                      : 'Subir documento'}
                </h2>
              </div>
              <button className="inline-action" onClick={closeDrawer}>
                Fechar
              </button>
            </div>

            {drawerMode === 'transaction' ? (
              <form className="drawer-form" onSubmit={submitTransaction}>
                <label>
                  Espaço
                  <select
                    value={transactionDraft.spaceId}
                    onChange={(event) => handleTransactionSpaceChange(event.target.value)}
                  >
                    {appData.spaces.map((space) => (
                      <option key={space.id} value={space.id}>
                        {space.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Conta
                  <select
                    value={transactionDraft.accountId}
                    onChange={(event) =>
                      setTransactionDraft((current) => ({ ...current, accountId: event.target.value }))
                    }
                  >
                    {accountsForSelectedSpace.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="form-grid">
                  <label>
                    Tipo
                    <select
                      value={transactionDraft.kind}
                      onChange={(event) =>
                        setTransactionDraft((current) => ({
                          ...current,
                          kind: event.target.value as TransactionDraft['kind'],
                        }))
                      }
                    >
                      <option value="despesa">Despesa</option>
                      <option value="receita">Receita</option>
                      <option value="debito">Débito</option>
                      <option value="credito">Crédito</option>
                    </select>
                  </label>

                  <label>
                    Data
                    <input
                      type="date"
                      value={transactionDraft.date}
                      onChange={(event) =>
                        setTransactionDraft((current) => ({ ...current, date: event.target.value }))
                      }
                    />
                  </label>
                </div>

                <label>
                  Contraparte
                  <input
                    value={transactionDraft.counterparty}
                    onChange={(event) =>
                      setTransactionDraft((current) => ({ ...current, counterparty: event.target.value }))
                    }
                    placeholder="Ex.: Academia Atlas"
                  />
                </label>

                <div className="form-grid">
                  <label>
                    Categoria
                    <input
                      value={transactionDraft.category}
                      onChange={(event) =>
                        setTransactionDraft((current) => ({ ...current, category: event.target.value }))
                      }
                      placeholder="Ex.: Saúde"
                    />
                  </label>

                  <label>
                    Valor
                    <input
                      value={transactionDraft.amount}
                      onChange={(event) =>
                        setTransactionDraft((current) => ({ ...current, amount: event.target.value }))
                      }
                      placeholder="0,00"
                    />
                  </label>
                </div>

                <button className="action-button primary" type="submit">
                  <Plus size={16} strokeWidth={2} />
                  Salvar lançamento
                </button>
              </form>
            ) : (
              <form className="drawer-form" onSubmit={submitIntake}>
                <label>
                  Espaço
                  <select
                    value={intakeDraft.spaceId}
                    onChange={(event) => handleIntakeSpaceChange(event.target.value)}
                  >
                    {appData.spaces.map((space) => (
                      <option key={space.id} value={space.id}>
                        {space.name}
                      </option>
                    ))}
                  </select>
                </label>

                {drawerMode === 'upload' ? (
                  <label>
                    Tipo de documento
                    <select
                      value={intakeDraft.docType}
                      onChange={(event) =>
                        setIntakeDraft((current) => ({
                          ...current,
                          docType: event.target.value as DocumentItem['type'],
                        }))
                      }
                    >
                      <option value="boleto">Boleto</option>
                      <option value="fatura">Fatura</option>
                      <option value="comprovante">Comprovante</option>
                      <option value="contrato">Contrato</option>
                      <option value="declaracao">Declaração</option>
                    </select>
                  </label>
                ) : (
                  <label>
                    Formato
                    <select
                      value={intakeDraft.importChannel}
                      onChange={(event) =>
                        setIntakeDraft((current) => ({
                          ...current,
                          importChannel: event.target.value as IntakeDraft['importChannel'],
                        }))
                      }
                    >
                      <option value="csv">CSV</option>
                      <option value="ofx">OFX</option>
                    </select>
                  </label>
                )}

                {drawerMode === 'import' ? (
                  <label>
                    Conta de destino
                    <select
                      value={intakeDraft.accountId}
                      onChange={(event) =>
                        setIntakeDraft((current) => ({ ...current, accountId: event.target.value }))
                      }
                    >
                      {appData.accounts
                        .filter((account) => account.spaceId === intakeDraft.spaceId)
                        .map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.name}
                          </option>
                        ))}
                    </select>
                  </label>
                ) : null}

                <label>
                  Observação
                  <textarea
                    value={intakeDraft.summary}
                    onChange={(event) =>
                      setIntakeDraft((current) => ({ ...current, summary: event.target.value }))
                    }
                    placeholder="Ex.: Fatura do cartão PJ de abril"
                  />
                </label>

                <button className="action-button" type="button" onClick={triggerFilePicker}>
                  <FolderOpen size={16} strokeWidth={2} />
                  Selecionar arquivo(s)
                </button>

                <div className="selected-files">
                  {selectedFiles.length ? (
                    selectedFiles.map((file) => <span key={file.name}>{file.name}</span>)
                  ) : (
                    <p>Nenhum arquivo selecionado ainda.</p>
                  )}
                </div>

                <button className="action-button primary" type="submit">
                  {drawerMode === 'import' ? <FileSpreadsheet size={16} strokeWidth={2} /> : <UploadCloud size={16} strokeWidth={2} />}
                  {drawerMode === 'import' ? 'Enviar para importação' : 'Enviar para o inbox'}
                </button>
              </form>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
};

interface MetricCardProps {
  label: string;
  value: string;
  detail: string;
}

const MetricCard = ({ label, value, detail }: MetricCardProps) => (
  <article className="metric-card">
    <span>{label}</span>
    <strong>{value}</strong>
    <p>{detail}</p>
  </article>
);

const HeroMiniCard = ({
  icon: Icon,
  title,
  value,
  description,
}: {
  icon: LucideIcon;
  title: string;
  value: string;
  description: string;
}) => (
  <article className="hero-mini-card">
    <small className="mini-card-label">
      <Icon size={15} strokeWidth={2} />
      {title}
    </small>
    <strong>{value}</strong>
    <p>{description}</p>
  </article>
);

const EmptyState = ({ title, description }: { title: string; description: string }) => (
  <div className="empty-state">
    <span className="empty-icon">
      <Inbox size={18} strokeWidth={2} />
    </span>
    <strong>{title}</strong>
    <p>{description}</p>
  </div>
);

const StatusTag = ({ label, tone }: { label: string; tone: 'success' | 'warning' | 'danger' | 'info' }) => (
  <span className={`status-tag ${tone}`}>{label}</span>
);

const PrimaryCell = ({ title, subtitle }: { title: string; subtitle: string }) => (
  <div className="primary-cell">
    <strong>{title}</strong>
    <small>{subtitle}</small>
  </div>
);

const AmountValue = ({ value }: { value: number }) => (
  <strong className={value < 0 ? 'amount-negative' : 'amount-positive'}>{formatCurrency(value)}</strong>
);

const AllocationList = ({
  items,
}: {
  items: { label: string; value: number; tone: 'lime' | 'cyan' | 'coral' }[];
}) => {
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1;

  return (
    <div className="list-graphic">
      {items.map((item) => (
        <div key={item.label} className="allocation-row">
          <div className="allocation-top">
            <strong>{item.label}</strong>
            <span>{formatCurrency(item.value)}</span>
          </div>
          <div className="allocation-track">
            <div
              className={`allocation-fill ${item.tone}`}
              style={{ width: `${(item.value / total) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

const CategoryList = ({ items }: { items: { name: string; amount: number }[] }) => {
  const maxValue = items[0]?.amount || 1;

  if (!items.length) {
    return (
      <EmptyState
        title="Sem despesas suficientes"
        description="Quando houver mais movimentações, as categorias aparecerão aqui."
      />
    );
  }

  return (
    <div className="list-graphic">
      {items.map((item) => (
        <div key={item.name} className="allocation-row">
          <div className="allocation-top">
            <strong>{item.name}</strong>
            <span>{formatCurrency(item.amount)}</span>
          </div>
          <div className="allocation-track">
            <div
              className="allocation-fill cyan"
              style={{ width: `${(item.amount / maxValue) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};

interface DataTableProps {
  title: string;
  subtitle: string;
  columns: string[];
  rows: Array<Array<string | ReactNode>>;
}

const DataTable = ({ title, subtitle, columns, rows }: DataTableProps) => (
  <section className="panel">
    <div className="panel-head">
      <div>
        <p className="eyebrow">{subtitle}</p>
        <h2>{title}</h2>
      </div>
    </div>

    {rows.length ? (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={`${title}-${rowIndex}`}>
                {row.map((cell, cellIndex) => (
                  <td key={`${title}-${rowIndex}-${cellIndex}`}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <EmptyState title="Nenhum resultado encontrado" description="Ajuste a busca ou o filtro atual." />
    )}
  </section>
);

export default App;
