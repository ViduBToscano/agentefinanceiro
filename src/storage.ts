import { data } from './data';
import type { AgentMessage, DataBundle } from './types';

const STORAGE_KEY = 'atlas-financeiro:v3';

export interface PersistedAppState {
  appData: DataBundle;
  messages: AgentMessage[];
  lastAction: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizeBundle = (bundle: Partial<DataBundle> | undefined): DataBundle => ({
  ...data,
  ...bundle,
  documentAssets: bundle?.documentAssets ?? data.documentAssets,
  messages: bundle?.messages ?? data.messages,
});

export const loadPersistedAppState = (): PersistedAppState | null => {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as unknown;
    if (!isObject(parsed)) return null;

    const appData = normalizeBundle(
      isObject(parsed.appData) ? (parsed.appData as Partial<DataBundle>) : undefined,
    );
    const messages = Array.isArray(parsed.messages)
      ? (parsed.messages as AgentMessage[])
      : appData.messages;
    const lastAction =
      typeof parsed.lastAction === 'string'
        ? parsed.lastAction
        : 'Dados restaurados do navegador.';

    return {
      appData: {
        ...appData,
        messages,
      },
      messages,
      lastAction,
    };
  } catch {
    return null;
  }
};

export const savePersistedAppState = (state: PersistedAppState) => {
  if (typeof window === 'undefined') return;

  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      ...state,
      appData: {
        ...state.appData,
        messages: state.messages,
      },
    }),
  );
};

export const clearPersistedAppState = () => {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEY);
};
