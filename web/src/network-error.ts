export function networkErrorMessage(error: unknown): string | undefined {
  if (error instanceof TypeError && /^(failed to fetch|fetch failed|networkerror when attempting to fetch resource\.?|load failed|network error)$/i.test(error.message)) {
    return 'Could not reach the server. Check your connection and try again.';
  }
}
