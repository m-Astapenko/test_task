import { ofType } from 'redux-observable';
import { merge } from 'rxjs';
import { filter, finalize, ignoreElements, map, switchMap, takeUntil, tap } from 'rxjs/operators';
import { stockWebSocket } from '../../services/websocket.ts';
import { wsLog } from '../../services/wsLogger.ts';
import { ITradeTdo } from '../../types/trade.ts';
import {
  StockAction,
  stocksWebSocketError,
  stocksWebSocketPriceUpdate,
} from '../actions/stockActions.ts';

const isTradeForSymbol = (message: unknown, symbol: string): message is ITradeTdo =>
  typeof message === 'object' &&
  message !== null &&
  (message as ITradeTdo).type === 'trade' &&
  (message as ITradeTdo).data.every((trade) => trade.s === symbol);

export const stockEpic = (action$: any) =>
  merge(
    stockWebSocket.connectionErrors$.pipe(
      map((message) => stocksWebSocketError(message))
    ),
    action$.pipe(
      ofType(StockAction.STOP_WEBSOCKET),
      tap((action: { payload?: string }) => {
        wsLog('epic STOP_WEBSOCKET', { payload: action.payload });
        stockWebSocket.unsubscribe();
      }),
      ignoreElements()
    ),
    action$.pipe(
      ofType(StockAction.START_WEBSOCKET),
      tap((action: { payload: string }) => {
        wsLog('epic START_WEBSOCKET', { symbol: action.payload });
      }),
      switchMap((action: { payload: string }) => {
        const symbol = action.payload;

        stockWebSocket.subscribe(symbol);

        wsLog('epic listening on messages$', { symbol });

        return stockWebSocket.messages$.pipe(
          tap((message) => {
            const matches = isTradeForSymbol(message, symbol);
            wsLog(matches ? 'epic trade accepted' : 'epic message filtered out', {
              symbol,
              messageType:
                typeof message === 'object' && message !== null
                  ? (message as { type?: string }).type
                  : typeof message,
            });
          }),
          filter((message) => isTradeForSymbol(message, symbol)),
          map((message) => stocksWebSocketPriceUpdate(message)),
          takeUntil(
            action$.pipe(
              ofType(StockAction.STOP_WEBSOCKET),
              tap(() => wsLog('epic takeUntil: STOP_WEBSOCKET', { symbol }))
            )
          ),
          finalize(() =>
            wsLog('epic inner stream finalized (symbol change or STOP)', { symbol })
          )
        );
      })
    )
  );
