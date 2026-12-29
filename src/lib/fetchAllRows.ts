const PAGE_SIZE = 1000;

/**
 * Loads every row of a query, page by page.
 *
 * The API returns at most 1000 rows per request, without raising an error.
 * The query must have a stable order, so that no row is repeated or skipped between pages.
 */
export async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const all: T[] = [];

  for (;;) {
    const { data, error } = await fetchPage(all.length, all.length + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data || data.length === 0) return all;
    all.push(...data);
  }
}
