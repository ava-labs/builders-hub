/** the stat and panel shapes the app cards share */
export type Fmt = "compact" | "percent" | "avax" | "usd" | "number";

export const stat = (label: string, column: string, format: Fmt, sub: string) => ({ label, column, agg: "max" as const, format, sub });
export const series = (column: string, label: string, mark: "bar" | "line" | "auto", format: Fmt = "compact") => ({ column, label, format, axis: "left" as const, mark, transform: "none" as const, dashed: false });
export const panel = (title: string, kind: "bar" | "line", s: ReturnType<typeof series>[], width: "full" | "half") => ({ title, kind, x: "t", series: s, markers: [], bands: [], stacked: false, sortDir: "desc" as const, referenceLines: [], width });
