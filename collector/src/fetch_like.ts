/** The part of `fetch` the collector calls. */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
