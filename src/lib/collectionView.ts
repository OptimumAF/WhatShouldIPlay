export const COLLECTION_PAGE_SIZE = 40;

interface CatalogTitle {
  id: string;
  name: string;
}

export interface CollectionRow extends CatalogTitle {
  available: boolean;
}

export function buildCollectionRows(
  catalogById: ReadonlyMap<string, CatalogTitle>,
  membership: ReadonlySet<string>,
  query: string,
): CollectionRow[] {
  const search = query.trim().toLowerCase();
  const available = Array.from(catalogById.values())
    .filter((game) => game.name.toLowerCase().includes(search) || game.id.toLowerCase().includes(search))
    .map(({ id, name }) => ({ id, name, available: true }));
  const unavailable = Array.from(membership)
    .filter((id) => !catalogById.has(id) && id.toLowerCase().includes(search))
    .map((id) => ({ id, name: id, available: false }));
  return [...available, ...unavailable];
}

export function paginateCollectionRows(rows: CollectionRow[], requestedPage: number) {
  const pageCount = Math.max(1, Math.ceil(rows.length / COLLECTION_PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), pageCount - 1);
  const start = page * COLLECTION_PAGE_SIZE;
  const visible = rows.slice(start, start + COLLECTION_PAGE_SIZE);
  return { page, pageCount, start, visible };
}
