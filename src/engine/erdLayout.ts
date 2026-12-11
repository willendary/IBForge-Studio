import { DiagramPosition, FirebirdDatabase } from './types';

export interface ErdRelation {
  id: string;
  name: string;
  fromTable: string;
  fromColumns: string[];
  toTable: string;
  toColumns: string[];
  cardinality: 'N : 1' | '1 : 1';
  onDelete?: string;
  onUpdate?: string;
}

export function extractErdRelations(db: FirebirdDatabase): ErdRelation[] {
  const relations: ErdRelation[] = [];
  for (const table of db.tables) {
    const pkCols = new Set(table.columns.filter((c) => c.primaryKey).map((c) => c.name));
    const uniqueColSets = table.constraints
      .filter((c) => c.type === 'UNIQUE' || c.type === 'PRIMARY KEY')
      .map((c) => c.columns.join(','));

    for (const c of table.constraints) {
      if (c.type === 'FOREIGN KEY' && c.refTable) {
        const isOneToOne =
          (c.columns.length === 1 && pkCols.has(c.columns[0]) && pkCols.size === 1) ||
          uniqueColSets.includes(c.columns.join(','));

        relations.push({
          id: `${table.name}-${c.name}`,
          name: c.name,
          fromTable: table.name,
          fromColumns: c.columns,
          toTable: c.refTable,
          toColumns: c.refColumns && c.refColumns.length > 0 ? c.refColumns : ['ID'],
          cardinality: isOneToOne ? '1 : 1' : 'N : 1',
          onDelete: c.onDelete,
          onUpdate: c.onUpdate,
        });
      }
    }
  }
  return relations;
}

export function getConnectedTableNeighborhood(
  tableName: string | null,
  relations: ErdRelation[]
): {
  connectedTables: Set<string>;
  connectedRelationIds: Set<string>;
  incoming: ErdRelation[];
  outgoing: ErdRelation[];
} {
  const connectedTables = new Set<string>();
  const connectedRelationIds = new Set<string>();
  const incoming: ErdRelation[] = [];
  const outgoing: ErdRelation[] = [];

  if (!tableName) {
    return { connectedTables, connectedRelationIds, incoming, outgoing };
  }

  connectedTables.add(tableName);
  for (const rel of relations) {
    if (rel.fromTable === tableName) {
      connectedTables.add(rel.toTable);
      connectedRelationIds.add(rel.id);
      outgoing.push(rel);
    }
    if (rel.toTable === tableName) {
      connectedTables.add(rel.fromTable);
      connectedRelationIds.add(rel.id);
      incoming.push(rel);
    }
  }

  return { connectedTables, connectedRelationIds, incoming, outgoing };
}

/**
 * Computes a clean left-to-right hierarchical ER layout placing parent
 * (referenced) tables in earlier columns and child tables to their right.
 */
export function computeHierarchicalErdLayout(
  db: FirebirdDatabase,
  relations: ErdRelation[]
): Record<string, DiagramPosition> {
  const outgoingCount = new Map<string, number>();
  const incomingCount = new Map<string, number>();
  for (const t of db.tables) {
    outgoingCount.set(t.name, 0);
    incomingCount.set(t.name, 0);
  }
  for (const r of relations) {
    if (r.fromTable === r.toTable) continue;
    outgoingCount.set(r.fromTable, (outgoingCount.get(r.fromTable) || 0) + 1);
    incomingCount.set(r.toTable, (incomingCount.get(r.toTable) || 0) + 1);
  }

  // Assign columns (tiers): 0 = root/referenced parents, 1 = intermediate, 2 = leaf child tables
  const tierBuckets: string[][] = [[], [], []];
  for (const t of db.tables) {
    const outC = outgoingCount.get(t.name) || 0;
    const inC = incomingCount.get(t.name) || 0;
    if (outC === 0 && inC > 0) {
      tierBuckets[0].push(t.name);
    } else if (outC > 0 && inC > 0) {
      tierBuckets[1].push(t.name);
    } else if (outC > 0) {
      tierBuckets[2].push(t.name);
    } else {
      tierBuckets[0].push(t.name);
    }
  }

  const nonEmptyTiers = tierBuckets.filter((b) => b.length > 0);
  const positions: Record<string, DiagramPosition> = {};
  const colSpacing = 330;

  nonEmptyTiers.forEach((tier, colIdx) => {
    let cursorY = 48;
    for (const tableName of tier) {
      const tbl = db.tables.find((t) => t.name === tableName);
      const cardHeight = 36 + (tbl?.columns.length || 4) * 24 + 24;
      positions[tableName] = {
        x: 56 + colIdx * colSpacing,
        y: cursorY,
      };
      cursorY += Math.max(220, cardHeight + 48);
    }
  });

  return positions;
}
