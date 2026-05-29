const PREFIX = '[StockWS]';

let connectionSeq = 0;

export const nextConnectionId = () => {
  connectionSeq += 1;
  return connectionSeq;
};

/** Logs in dev, or when localStorage DEBUG_WS=1 */
export const wsLog = (event: string, detail?: Record<string, unknown>) => {
  const enabled =
    import.meta.env.DEV || localStorage.getItem('DEBUG_WS') === '1';

  if (!enabled) {
    return;
  }

  const time = new Date().toISOString().slice(11, 23);
  if (detail) {
    console.log(`${PREFIX} ${time} ${event}`, detail);
  } else {
    console.log(`${PREFIX} ${time} ${event}`);
  }
};
