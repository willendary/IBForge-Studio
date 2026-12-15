export type SqlValue = string | number | boolean | null;

export interface RowRecord {
  [column: string]: SqlValue;
}

export interface DomainDef {
  name: string;
  dataType: string; // e.g., INTEGER, VARCHAR(120), NUMERIC(15,2), TIMESTAMP, BLOB SUB_TYPE TEXT
  notNull: boolean;
  defaultValue?: string;
  checkConstraint?: string;
  charset?: string;
  collation?: string;
  description?: string;
}

export interface ColumnDef {
  name: string;
  domain?: string;
  dataType: string;
  notNull: boolean;
  primaryKey?: boolean;
  defaultValue?: string;
  computedBy?: string;
  description?: string;
}

export interface ConstraintDef {
  name: string;
  type: 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK';
  columns: string[];
  refTable?: string;
  refColumns?: string[];
  onUpdate?: 'NO ACTION' | 'CASCADE' | 'SET NULL' | 'SET DEFAULT';
  onDelete?: 'NO ACTION' | 'CASCADE' | 'SET NULL' | 'SET DEFAULT';
  checkExpression?: string;
}

export interface IndexDef {
  name: string;
  tableName: string;
  columns: string[];
  unique: boolean;
  descending: boolean;
  active: boolean;
  selectivity: number;
  expression?: string;
  condition?: string;
}

export interface TableDef {
  name: string;
  description?: string;
  columns: ColumnDef[];
  constraints: ConstraintDef[];
  indices: IndexDef[];
  rows: RowRecord[];
}

export interface ViewDef {
  name: string;
  sql: string;
  columns: string[];
  description?: string;
}

export interface ProcParam {
  name: string;
  dataType: string;
  direction: 'IN' | 'OUT';
  defaultValue?: string;
}

export interface ProcedureDef {
  name: string;
  params: ProcParam[];
  body: string;
  description?: string;
}

export interface TriggerDef {
  name: string;
  tableName?: string; // undefined for database triggers (ON CONNECT / ON TRANSACTION START)
  active: boolean;
  timing: 'BEFORE' | 'AFTER' | 'ON';
  events: string[]; // ['INSERT', 'UPDATE', 'DELETE'] or ['CONNECT', 'DISCONNECT', 'TRANSACTION START']
  position: number;
  body: string;
  description?: string;
}

export interface GeneratorDef {
  name: string;
  value: number;
  increment: number;
  description?: string;
}

export interface ExceptionDef {
  name: string;
  message: string;
  description?: string;
}

export interface FunctionDef {
  name: string;
  kind: 'PSQL' | 'UDF';
  params: ProcParam[];
  returnType: string;
  moduleName?: string;
  entryPoint?: string;
  body?: string;
  description?: string;
}

export interface PackageDef {
  name: string;
  header: string;
  body: string;
  description?: string;
}

export interface RoleDef {
  name: string;
  owner: string;
  description?: string;
}

export interface UserDef {
  username: string;
  firstName: string;
  lastName: string;
  admin: boolean;
  active: boolean;
  roles: string[];
}

export interface GrantDef {
  id: string;
  objectType: 'TABLE' | 'VIEW' | 'PROCEDURE' | 'FUNCTION' | 'PACKAGE' | 'GENERATOR' | 'ROLE';
  objectName: string;
  grantee: string; // username or role or PUBLIC
  fieldName?: string;
  privileges: ('SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'REFERENCES' | 'EXECUTE' | 'USAGE')[];
  withGrantOption: boolean;
}

export interface ObjectDependency {
  objectName: string;
  objectType: string;
  fieldName?: string;
  direction: 'DEPENDS_ON' | 'USED_BY';
}

export interface DiagramPosition {
  x: number;
  y: number;
}

export type DbEnvironment = 'PRODUCAO' | 'HOMOLOGACAO' | 'DESENVOLVIMENTO';

export type DatabaseFolderColor = 'amber' | 'blue' | 'emerald' | 'red' | 'violet' | 'slate';

export interface DatabaseFolder {
  id: string;
  name: string;
  parentId?: string;
  color?: DatabaseFolderColor;
}

export interface SshTunnelConfig {
  enabled: boolean;
  host: string;
  port: number;
  user: string;
}

export interface MetadataVersionEntry {
  id: string;
  databaseId: string;
  databaseAlias: string;
  objectType: string;
  objectName: string;
  author: string;
  timestamp: string;
  comment: string;
  ddl: string;
}

export interface ScheduledTask {
  id: string;
  name: string;
  databaseId: string;
  taskType: 'GBAK_BACKUP' | 'NBACKUP_INC' | 'GFIX_SWEEP' | 'IBEBLOCK_SCRIPT';
  cronLabel: string;
  enabled: boolean;
  lastRunAt?: string;
  lastStatus?: 'SUCESSO' | 'ERRO' | 'SIMULADO';
  lastLog?: string;
  scriptBody?: string;
}

export interface FirebirdDatabase {
  id: string;
  alias: string;
  folderId?: string;
  environment?: DbEnvironment;
  server: string;
  port: number;
  filePath: string;
  fbClientPath?: string;
  wireCrypt?: 'Required' | 'Enabled' | 'Disabled';
  sshTunnel?: SshTunnelConfig;
  nbackupState?: 'NORMAL' | 'STALLED' | 'MERGE';
  nbackupLevel?: number;
  replicationMode?: 'NONE' | 'SYNC' | 'ASYNC';
  replicationJournalSeq?: number;
  charset: 'UTF8' | 'WIN1252' | 'ISO8859_1' | 'NONE';
  dialect: 1 | 3;
  pageSize: 4096 | 8192 | 16384 | 32768;
  odsVersion: string;
  serverVersion: string;
  username: string;
  role?: string;
  connected: boolean;
  createdAt: string;
  sweepInterval: number;
  pageBuffers: number;
  oldestTransaction: number;
  oldestActive: number;
  oldestSnapshot?: number;
  nextTransaction: number;
  forcedWrites?: boolean;
  readOnly?: boolean;
  pages?: number;
  currentConnectionId?: number;
  defaultSelectLimit?: number;
  queryTimeoutMs?: number;
  domains: DomainDef[];
  tables: TableDef[];
  views: ViewDef[];
  procedures: ProcedureDef[];
  triggers: TriggerDef[];
  generators: GeneratorDef[];
  exceptions: ExceptionDef[];
  functions: FunctionDef[];
  packages: PackageDef[];
  roles: RoleDef[];
  users: UserDef[];
  grants: GrantDef[];
  diagramPositions: Record<string, DiagramPosition>;
}

export interface TablePerfStat {
  tableName: string;
  indexedReads: number;
  nonIndexedReads: number;
  inserts: number;
  updates: number;
  deletes: number;
  backouts?: number;
  purges?: number;
  expunges?: number;
}

export interface QueryIoStats {
  reads: number;
  writes: number;
  fetches: number;
  marks: number;
  currentMemory?: number;
  maxMemory?: number;
}

export interface ExecutionPlan {
  planText: string;
  explainedPlanText?: string;
  naturalScans: string[];
  indexedScans: { table: string; index: string }[];
  sortUsed?: boolean;
  estimatedCost: number;
  hints: string[];
}

export interface QueryResult {
  success: boolean;
  statementType: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'DDL' | 'EXEC_PROC' | 'TRANSACTION' | 'SCRIPT';
  columns: { name: string; dataType: string }[];
  rows: RowRecord[];
  rowsAffected: number;
  message: string;
  error?: string;
  iscErrorCode?: string;
  sqlState?: string;
  durationMs: number;
  prepareMs: number;
  plan?: ExecutionPlan;
  perfStats: TablePerfStat[];
  ioStats?: QueryIoStats;
  mutatedDatabase?: FirebirdDatabase;
}

export type IsolationLevel =
  | 'READ COMMITTED'
  | 'READ COMMITTED READ ONLY'
  | 'SNAPSHOT (CONCURRENCY)'
  | 'CONSISTENCY (TABLE STABILITY)';

export interface TransactionOptions {
  isolation?: IsolationLevel;
  waitMode?: 'WAIT' | 'NO WAIT';
  lockTimeoutSec?: number;
  readOnly?: boolean;
}

export interface TransactionState {
  active: boolean;
  txId: number;
  isolation: IsolationLevel;
  waitMode?: 'WAIT' | 'NO WAIT';
  autoCommit: boolean;
  pendingOps: number;
  startedAt?: string;
  snapshot?: FirebirdDatabase;
}

export interface SqlHistoryItem {
  id: string;
  databaseAlias: string;
  sql: string;
  executedAt: string;
  durationMs: number;
  rowsAffected: number;
  success: boolean;
  error?: string;
}

export interface TraceEvent {
  id: string;
  timestamp: string;
  databaseAlias: string;
  user: string;
  txId: number;
  eventType: 'STATEMENT_EXECUTE' | 'TRANSACTION_START' | 'TRANSACTION_COMMIT' | 'TRANSACTION_ROLLBACK' | 'DDL_CHANGE' | 'SERVICE_OP' | 'ERROR';
  sql: string;
  durationMs: number;
  rowsAffected: number;
  plan?: string;
}

export interface CompareDiffItem {
  id: string;
  objectType:
    | 'DOMAIN'
    | 'GENERATOR'
    | 'EXCEPTION'
    | 'TABLE'
    | 'COLUMN'
    | 'CONSTRAINT'
    | 'INDEX'
    | 'VIEW'
    | 'FUNCTION'
    | 'PACKAGE'
    | 'PROCEDURE'
    | 'TRIGGER'
    | 'ROLE'
    | 'GRANT';
  objectName: string;
  status: 'ONLY_IN_SOURCE' | 'ONLY_IN_TARGET' | 'MODIFIED';
  sourceDetail?: string;
  targetDetail?: string;
  sourceDdl?: string;
  targetDdl?: string;
  syncSql: string;
  destructive?: boolean;
}

export interface DataDiffRow {
  pkKey: string;
  status: 'INSERT' | 'UPDATE' | 'DELETE';
  sourceRow?: RowRecord;
  targetRow?: RowRecord;
  changedColumns?: string[];
  syncSql: string;
}

export interface IbeBlockOutput {
  success: boolean;
  logs: { time: string; level: 'INFO' | 'PROGRESS' | 'OUTPUT' | 'ERROR'; text: string }[];
  exportedFiles: { filename: string; content: string; mimeType: string }[];
  variables: Record<string, SqlValue>;
  durationMs: number;
  mutatedDatabase?: FirebirdDatabase;
}

export interface DebugFrame {
  lineNumber: number;
  statement: string;
  variables: Record<string, SqlValue>;
  changedVars?: string[];
  outputRows: RowRecord[];
  log: string;
}

export interface DebugSession {
  procedureName: string;
  lines: string[];
  executableLines: number[];
  breakpoints: number[];
  currentStepIndex: number;
  steps: DebugFrame[];
  finished: boolean;
  error?: string;
  usedRealDatabase?: boolean;
}
