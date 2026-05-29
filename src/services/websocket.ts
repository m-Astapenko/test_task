import { Observable, Subject } from 'rxjs';
import { webSocket, WebSocketSubject } from 'rxjs/webSocket';
import { nextConnectionId, wsLog } from './wsLogger.ts';

const FINNHUB_TOKEN = import.meta.env.VITE_FINNHUB_TOKEN;

if (!FINNHUB_TOKEN) {
  console.error(
    '[StockWS] Missing VITE_FINNHUB_TOKEN. Copy .env.example to .env and add your Finnhub API key.'
  );
}

const WS_URL = FINNHUB_TOKEN
  ? `wss://ws.finnhub.io?token=${FINNHUB_TOKEN}`
  : '';

let socket$: WebSocketSubject<unknown> | null = null;
let currentSymbol: string | null = null;
let isOpen = false;
let activeConnectionId = 0;

const messages$ = new Subject<unknown>();
const connectionError$ = new Subject<string>();
let socketSubscription: { unsubscribe: () => void } | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

const connectionState = () => ({
  connectionId: activeConnectionId,
  isOpen,
  hasSocket: Boolean(socket$),
  hasSocketSubscription: Boolean(socketSubscription),
  currentSymbol,
});

const sendSubscribe = (symbol: string, reason: string) => {
  wsLog('→ subscribe send', { ...connectionState(), symbol, reason });
  socket$?.next({ type: 'subscribe', symbol });
};

const sendUnsubscribe = (symbol: string, reason: string) => {
  wsLog('→ unsubscribe send', { ...connectionState(), symbol, reason });
  socket$?.next({ type: 'unsubscribe', symbol });
};

const teardownSocket = (reason: string) => {
  wsLog('teardown socket', { ...connectionState(), reason });

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  isOpen = false;
  socketSubscription?.unsubscribe();
  socketSubscription = null;
  socket$ = null;
};

const notifyConnectionError = (message: string) => {
  wsLog('connection error reported to UI', { message });
  connectionError$.next(message);
};

const scheduleReconnect = (reason: string) => {
  if (!currentSymbol || reconnectTimer) {
    wsLog('reconnect skipped', {
      ...connectionState(),
      reason,
      hasSymbol: Boolean(currentSymbol),
      timerPending: Boolean(reconnectTimer),
    });
    return;
  }

  wsLog('reconnect scheduled in 3s', { ...connectionState(), reason });
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    wsLog('reconnect firing', connectionState());
    connect('reconnect-timer');
  }, 3000);
};

const connect = (reason: string) => {
  if (socket$) {
    wsLog('connect skipped (socket already exists)', {
      ...connectionState(),
      reason,
    });
    return;
  }

  if (!WS_URL) {
    notifyConnectionError(
      'Missing Finnhub API key. Set VITE_FINNHUB_TOKEN in .env and restart the dev server.'
    );
    return;
  }

  activeConnectionId = nextConnectionId();

  wsLog('connect starting', {
    ...connectionState(),
    reason,
    tokenPreview: `${FINNHUB_TOKEN!.slice(0, 4)}…`,
  });

  socket$ = webSocket({
    url: WS_URL,
    openObserver: {
      next: () => {
        isOpen = true;
        wsLog('socket OPEN', connectionState());

        if (currentSymbol) {
          sendSubscribe(currentSymbol, 'openObserver');
        } else {
          wsLog('open but no currentSymbol — subscribe skipped', connectionState());
        }
      },
    },
    closeObserver: {
      next: (event) => {
        isOpen = false;
        wsLog('socket CLOSE (closeObserver)', {
          ...connectionState(),
          code: event.code,
          reason: event.reason,
          wasClean: event.wasClean,
        });
      },
    },
  });

  socketSubscription = socket$.subscribe({
    next: (message) => {
      const preview =
        typeof message === 'object' && message !== null
          ? {
              type: (message as { type?: string }).type,
              dataLength: Array.isArray((message as { data?: unknown[] }).data)
                ? (message as { data: unknown[] }).data.length
                : undefined,
            }
          : message;

      wsLog('← message received', { ...connectionState(), preview });
      messages$.next(message);
    },
    error: (err) => {
      const wasConnected = isOpen;

      wsLog('socket stream ERROR', {
        ...connectionState(),
        wasConnected,
        error: err,
        errorType: err?.constructor?.name,
        code: (err as CloseEvent)?.code,
        reason: (err as CloseEvent)?.reason,
      });

      teardownSocket('stream-error');

      if (wasConnected && currentSymbol) {
        scheduleReconnect('stream-error');
      } else {
        notifyConnectionError(
          'WebSocket handshake failed. Check VITE_FINNHUB_TOKEN in .env (get a free key at finnhub.io) and restart npm run dev.'
        );
      }
    },
    complete: () => {
      const wasConnected = isOpen;

      wsLog('socket stream COMPLETE', { ...connectionState(), wasConnected });
      teardownSocket('stream-complete');

      if (wasConnected && currentSymbol) {
        scheduleReconnect('stream-complete');
      }
    },
  });

  wsLog('socket subscription attached', connectionState());
};

export const stockWebSocket = {
  messages$: messages$ as Observable<unknown>,
  connectionErrors$: connectionError$.asObservable(),

  subscribe(symbol: string) {
    wsLog('subscribe() called', { ...connectionState(), symbol });

    if (currentSymbol && currentSymbol !== symbol && isOpen) {
      sendUnsubscribe(currentSymbol, 'symbol-switch');
    }

    currentSymbol = symbol;
    connect('subscribe');

    if (isOpen) {
      sendSubscribe(symbol, 'already-open');
    } else {
      wsLog('subscribe queued until OPEN', { ...connectionState(), symbol });
    }
  },

  unsubscribe() {
    wsLog('unsubscribe() called', connectionState());

    if (currentSymbol && isOpen) {
      sendUnsubscribe(currentSymbol, 'unsubscribe()');
    }

    currentSymbol = null;

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      wsLog('reconnect timer cleared (unsubscribe)', connectionState());
    }
  },
};
