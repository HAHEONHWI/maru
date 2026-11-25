/** POSIX shell quoting. Safe characters stay bare; everything else is single-quoted. */
export function shellQuote(value: string): string {
  return /^[A-Za-z0-9._/=:@%+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

export function quotePaths(paths: readonly string[]): string {
  return paths
    .filter((path) => path !== '')
    .map(shellQuote)
    .join(' ')
}
