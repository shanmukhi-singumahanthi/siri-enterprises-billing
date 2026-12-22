import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, invalidateApiCache } from '@/lib/api';

export type SyncUiStatus = 'ONLINE' | 'OFFLINE' | 'PENDING_SYNC' | 'SYNCING' | 'SYNC_FAILED';

export interface RuntimeStatus {
  runtimeType: 'CLOUD' | 'LOCAL_DUAL';
  modePreference: 'auto' | 'online' | 'offline';
  activeMode: 'ONLINE' | 'OFFLINE';
  syncStatus: SyncUiStatus;
  neonReachable: boolean;
  sqliteReady: boolean;
  sqliteProductCount: number;
  pendingCount: number;
  failedCount: number;
  openConflictCount: number;
  lastPullAt: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  offlineSeriesPreview: string;
  autoSyncEnabled?: boolean;
}

export interface SyncQueueEntry {
  id: string;
  client_tx_id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload_json: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  synced_at: string | null;
}

interface RuntimeContextValue {
  status: RuntimeStatus;
  browserOnline: boolean;
  busyAction: 'sync' | 'pull' | 'mode' | null;
  actionMessage: string | null;
  actionError: string | null;
  clearNotices: () => void;
  refreshStatus: (probe?: boolean) => Promise<void>;
  switchMode: (mode: 'auto' | 'online' | 'offline') => Promise<void>;
  triggerSync: () => Promise<void>;
  triggerPull: () => Promise<void>;
  fetchQueue: () => Promise<SyncQueueEntry[]>;
}

const DEFAULT_STATUS: RuntimeStatus = {
  runtimeType: 'CLOUD',
  modePreference: 'online',
  activeMode: 'ONLINE',
  syncStatus: 'ONLINE',
  neonReachable: true,
  sqliteReady: false,
  sqliteProductCount: 0,
  pendingCount: 0,
  failedCount: 0,
  openConflictCount: 0,
  lastPullAt: null,
  lastSyncAt: null,
  lastSyncError: null,
  offlineSeriesPreview: 'SE-OFF/{FY}/0001',
};

const RuntimeContext = createContext<RuntimeContextValue | null>(null);

export function RuntimeProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<RuntimeStatus>(DEFAULT_STATUS);
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [busyAction, setBusyAction] = useState<'sync' | 'pull' | 'mode' | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const clearNotices = useCallback(() => {
    setActionMessage(null);
    setActionError(null);
  }, []);

  const refreshStatus = useCallback(async (probe = false) => {
    try {
      const data = await apiRequest<RuntimeStatus>(
        `/api/runtime/status${probe ? '?probe=true' : ''}`
      );
      setStatus(data);
    } catch {
      setStatus((prev) => ({
        ...prev,
        activeMode: 'OFFLINE',
        syncStatus: 'OFFLINE',
        neonReachable: false,
      }));
    }
  }, []);

  useEffect(() => {
    void refreshStatus(false);
    const interval = setInterval(() => {
      void refreshStatus(false);
    }, 15_000);

    const handleOnline = () => {
      setBrowserOnline(true);
      void refreshStatus(true);
    };
    const handleOffline = () => {
      setBrowserOnline(false);
      void refreshStatus(true);
    };

    const handleMutation = () => {
      void refreshStatus(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('siri:mutation', handleMutation);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('siri:mutation', handleMutation);
    };
  }, [refreshStatus]);

  const switchMode = useCallback(async (mode: 'auto' | 'online' | 'offline') => {
    setBusyAction('mode');
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await apiRequest<{ message: string; status: RuntimeStatus }>('/api/runtime/mode', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      invalidateApiCache();
      setStatus(res.status);
      setActionMessage(res.message);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to switch runtime mode.');
    } finally {
      setBusyAction(null);
    }
  }, []);

  const triggerSync = useCallback(async () => {
    setBusyAction('sync');
    setActionError(null);
    setActionMessage(null);
    setStatus((prev) => ({ ...prev, syncStatus: 'SYNCING' }));
    try {
      const res = await apiRequest<{ message: string; status: RuntimeStatus }>('/api/runtime/sync', {
        method: 'POST',
      });
      invalidateApiCache();
      setStatus(res.status);
      setActionMessage(res.message);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Sync failed. All pending local transactions remain safely preserved.'
      );
      await refreshStatus(true);
    } finally {
      setBusyAction(null);
    }
  }, [refreshStatus]);

  const triggerPull = useCallback(async () => {
    setBusyAction('pull');
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await apiRequest<{ message: string; status: RuntimeStatus }>('/api/runtime/pull', {
        method: 'POST',
      });
      invalidateApiCache();
      setStatus(res.status);
      setActionMessage(res.message);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to refresh local catalog.');
    } finally {
      setBusyAction(null);
    }
  }, []);

  const fetchQueue = useCallback(async (): Promise<SyncQueueEntry[]> => {
    const res = await apiRequest<{ entries: SyncQueueEntry[] }>('/api/runtime/queue');
    return res.entries;
  }, []);

  return (
    <RuntimeContext.Provider
      value={{
        status,
        browserOnline,
        busyAction,
        actionMessage,
        actionError,
        clearNotices,
        refreshStatus,
        switchMode,
        triggerSync,
        triggerPull,
        fetchQueue,
      }}
    >
      {children}
    </RuntimeContext.Provider>
  );
}

export function useRuntime() {
  const ctx = useContext(RuntimeContext);
  if (!ctx) throw new Error('useRuntime must be used inside RuntimeProvider');
  return ctx;
}
