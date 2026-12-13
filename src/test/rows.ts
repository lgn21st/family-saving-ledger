import type { SupabaseFromClient } from "../types";
import { queryMock } from "./setup";

// Evaluate filters before counting and slicing, even when the caller chains them differently.
export const fromRows = (
  rowsFor: (table: string) => readonly Record<string, unknown>[],
): SupabaseFromClient["from"] => (table) => ({
  select: (_columns, options) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    const order: Array<[string, number]> = [];
    let start = 0;
    let end: number | undefined;
    let limit: number | undefined;
    const query = queryMock(() => {
      const rows = rowsFor(table).filter(row => filters.every(matches => matches(row)));
      rows.sort((a, b) => {
        for (const [field, direction] of order) {
          const diff = String(a[field]).localeCompare(String(b[field]));
          if (diff) return direction * diff;
        }
        return 0;
      });
      return {
        data: rows.slice(start, end).slice(0, limit),
        count: options?.count ? rows.length : null,
        error: null,
      };
    });
    query.eq.mockImplementation((field, value) => {
      filters.push(row => row[field] === value);
      return query;
    });
    query.in.mockImplementation((field, values) => {
      filters.push(row => values.includes(row[field]));
      return query;
    });
    query.gte.mockImplementation((field, value) => {
      filters.push(row => String(row[field]) >= String(value));
      return query;
    });
    query.order.mockImplementation((field, opts) => {
      order.push([field, opts?.ascending === false ? -1 : 1]);
      return query;
    });
    query.range.mockImplementation((from, to) => {
      start = from;
      end = to + 1;
      return query;
    });
    query.limit.mockImplementation(count => {
      limit = count;
      return query;
    });
    return query;
  },
});
