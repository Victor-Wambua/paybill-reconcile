import { useEffect, useState } from 'react';

export interface Route {
  /** First segment: home, data, review, reconcile, help. */
  page: string;
  /** Second segment, if any (a payment id). */
  id: string | null;
}

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const page = ['data', 'review', 'reconcile', 'help'].includes(parts[0] ?? '')
    ? (parts[0] as string)
    : 'home';
  return { page, id: parts[1] ?? null };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const href = (page: string, id?: number | string | null): string =>
  page === 'home' ? '#/' : `#/${page}${id === undefined || id === null ? '' : `/${id}`}`;

export function go(page: string, id?: number | string | null): void {
  window.location.hash = href(page, id);
}
