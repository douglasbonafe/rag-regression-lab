/** Minimal `--flag value` parser; positional arguments are returned in `_`. */
export function parseArgs(argv: string[]): { _: string[]; flags: Record<string, string> } {
  const out = { _: [] as string[], flags: {} as Record<string, string> };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new Error(`${a} needs a value`);
      out.flags[a.slice(2)] = next;
      i++;
    } else out._.push(a);
  }
  return out;
}
