export type Status = "assigned" | "stored" | "unknown";
export type Link = { name: string; status: Status };
export type Topic = { name: string; partitions: number; groups: Link[] };
export type Group = { checkedAt?: string; partial?: boolean; name: string; state: string; topics: Link[] };
export type Catalog = { synthetic?: boolean; revision?: string; checked: number; indexedAt?: string; warnings?: string[]; topics: Topic[]; groups: Group[] };
export type Issue = "missing" | "denied" | "partial" | "error" | "out-of-range";
export type Reading = { value: string; issue?: never } | { value?: never; issue: Issue };
export type Row = {
  id: number;
  assignment: { member?: string; issue?: Issue };
  committed: Reading;
  start: Reading;
  end: Reading;
  lag: Reading;
};
export type Snapshot = { status?: Status; measuredAt: string; rows: Row[] };
export type Column = "id" | "assignment" | "committed" | "end" | "lag";
export type Sort = { column: Column; descending: boolean };
export type Filter = "all" | "assigned" | "behind" | "unknown";

export const issues: Record<Issue, string> = {
  missing: "No commit",
  denied: "Access denied",
  partial: "Partial data",
  error: "Read error",
  "out-of-range": "Out of range",
};

export function matches(name: string, search: string) {
  return name.toLowerCase().includes(search.toLowerCase().trim());
}

export function accepts(row: Row, filter: Filter) {
  switch (filter) {
    case "all": return true;
    case "assigned": return Boolean(row.assignment.member);
    case "behind": return row.lag.value !== undefined && BigInt(row.lag.value) > 0n;
    case "unknown": return Boolean(row.assignment.issue || row.lag.issue);
  }
}

function key(row: Row, column: Column) {
  if (column === "id") return row.id;
  if (column === "assignment") return row.assignment.member;
  const value = row[column].value;
  return value === undefined ? undefined : BigInt(value);
}

export function visibleRows(rows: Row[], filter: Filter, sort: Sort) {
  return rows.filter(row => accepts(row, filter)).sort((a, b) => {
    const x = key(a, sort.column), y = key(b, sort.column);
    if (x === y) return a.id - b.id;
    // Missing observations always follow known values, including zero.
    if (x === undefined) return 1;
    if (y === undefined) return -1;
    return (x < y ? -1 : 1) * (sort.descending ? -1 : 1);
  });
}

export function maxLag(rows: Row[]) {
  let max = 0n;
  for (const {lag} of rows) {
    if (lag.value !== undefined && BigInt(lag.value) > max) max = BigInt(lag.value);
  }
  return max;
}
