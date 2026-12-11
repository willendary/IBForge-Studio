export type SessionHealthState = 'CONNECTED' | 'DEGRADED' | 'RECONNECTING' | 'DISCONNECTED';

export interface SessionHealthEntry {
  status: SessionHealthState;
  reason?: string;
  pendingOpsLost?: number;
  wasDml?: boolean;
  lastCheckedAt?: number;
}

const CONNECTION_LOST_PATTERNS = [
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /EPIPE/i,
  /ETIMEDOUT/i,
  /ENOTCONN/i,
  /EHOSTUNREACH/i,
  /ENETUNREACH/i,
  /socket hang up/i,
  /socket (?:is )?closed/i,
  /error reading data from the connection/i,
  /error writing data to the connection/i,
  /unable to complete network request/i,
  /connection lost/i,
  /connection closed/i,
  /broken pipe/i,
  /network request to host/i,
  /isc_network_error/i,
  /335544721/,
  /335544726/,
  /335544727/,
  /335544741/,
  /conex[aã]o\s+(?:perdida|encerrada|fechada|caiu)/i,
  /banco\s+desconectado/i,
];

const CONNECTION_LOST_SQLSTATES = new Set(['08001', '08003', '08004', '08006', '08007']);

export function isConnectionLostError(
  errorText?: string | null,
  iscErrorCode?: string | null,
  sqlState?: string | null
): boolean {
  if (sqlState && CONNECTION_LOST_SQLSTATES.has(sqlState.trim().toUpperCase())) {
    return true;
  }
  const combined = `${errorText || ''} ${iscErrorCode || ''}`.trim();
  if (!combined) return false;
  return CONNECTION_LOST_PATTERNS.some((re) => re.test(combined));
}

export function isWriteOrDmlStatement(sql: string): boolean {
  const cleaned = sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim();
  if (!cleaned) return false;
  return /^(INSERT|UPDATE|DELETE|MERGE|EXECUTE|CREATE|ALTER|DROP|RECREATE|GRANT|REVOKE)\b/i.test(
    cleaned
  );
}

export function getReconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(8000, 1000 * Math.pow(2, safeAttempt));
}

export function buildSessionLostSummary(
  alias: string,
  pendingOps: number,
  wasDml: boolean
): {
  title: string;
  detail: string;
  requireManualRerun: boolean;
} {
  const title = `Conexão perdida com "${alias}".`;
  if (pendingOps > 0 && wasDml) {
    return {
      title,
      detail: `Havia ${pendingOps} operação(ões) não confirmada(s) na transação; o servidor descartou alterações pendentes e o comando de escrita NÃO foi reexecutado automaticamente. Reconecte e revise antes de rodar novamente.`,
      requireManualRerun: true,
    };
  }
  if (pendingOps > 0) {
    return {
      title,
      detail: `Havia ${pendingOps} operação(ões) pendente(s) na transação anterior, que foi encerrada pelo servidor. Clique em Reconectar para abrir uma nova sessão segura.`,
      requireManualRerun: true,
    };
  }
  if (wasDml) {
    return {
      title,
      detail:
        'O comando de alteração/DDL não foi reexecutado automaticamente para evitar duplicidade. Reconecte e valide o estado dos dados antes de executar novamente.',
      requireManualRerun: true,
    };
  }
  return {
    title,
    detail:
      'A sessão com o servidor Firebird foi interrompida. Clique em Reconectar para restaurar a conexão sem perder suas abas.',
    requireManualRerun: false,
  };
}
