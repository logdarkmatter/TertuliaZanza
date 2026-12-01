export function getShareUrl(href: string): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.hash = href;
  return url.href;
}

export function getAccessDestination(value: string | null | undefined): string | undefined {
  return value && /^#\/(?:groups|join|discover|calendar|admin|profile)(?:[/?]|$)/.test(value) ? value : undefined;
}
