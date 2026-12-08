import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  StudioBuildOutcome,
  StudioWorkspaceState,
  StudioWsMessage,
} from '../../server/types.js';

export type WsStatus = 'connecting' | 'live' | 'reconnecting';

export function useStudioState() {
  const [state, setState] = useState<StudioWorkspaceState | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [building, setBuilding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const reconnectAttempt = useRef(0);
  const hasConnectedOnce = useRef(false);

  const fetchSnapshot = useCallback(async () => {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as StudioWorkspaceState;
      setState(data);
    }
  }, []);

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws`;
      ws = new WebSocket(url);

      ws.addEventListener('open', () => {
        if (closed) return;
        setWsStatus('live');
        reconnectAttempt.current = 0;
        // M2 contract: On WebSocket reconnect, fetch the current snapshot
        if (hasConnectedOnce.current) {
          void fetchSnapshot();
        }
        hasConnectedOnce.current = true;
      });

      ws.addEventListener('message', (ev) => {
        if (closed) return;
        try {
          const msg = JSON.parse(String(ev.data)) as StudioWsMessage;
          if (msg.type === 'state') {
            setState(msg.payload);
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.addEventListener('close', () => {
        if (closed) return;
        setWsStatus('reconnecting');
        const delay = Math.min(3000, 300 * Math.pow(1.6, reconnectAttempt.current++));
        retryTimer = setTimeout(connect, delay);
      });
    };

    void fetchSnapshot();
    connect();

    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (ws) ws.close();
    };
  }, [fetchSnapshot]);

  const triggerRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      if (res.ok) {
        setState((await res.json()) as StudioWorkspaceState);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  const triggerBuild = useCallback(async (): Promise<StudioBuildOutcome | null> => {
    setBuilding(true);
    try {
      const res = await fetch('/api/build', { method: 'POST' });
      const data = (await res.json()) as StudioBuildOutcome;
      await fetchSnapshot();
      return data;
    } finally {
      setBuilding(false);
    }
  }, [fetchSnapshot]);

  return {
    state,
    wsStatus,
    building,
    refreshing,
    triggerRefresh,
    triggerBuild,
  };
}
