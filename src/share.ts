export function getShareUrl(href: string): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.hash = href;
  return url.href;
}

export function getAccessDestination(value: string | null | undefined): string | undefined {
  return value && /^#\/(?:groups|join|discover|calendar|admin|profile|drafts|presidency)(?:[/?]|$)/.test(value) ? value : undefined;
}

export function getHelpHref(next?: string): string {
  return `#/help${next ? `?${new URLSearchParams({ next })}` : ''}`;
}
