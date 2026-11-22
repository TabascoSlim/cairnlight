/**
 * A note's raw text, one numbered line per row, with an optional highlighted
 * range. Each row gets id `${idPrefix}${n}` so it can be scrolled to.
 */
export function NoteLines({
  content,
  highlight,
  idPrefix = "L",
}: {
  content: string;
  highlight?: [number, number] | null;
  idPrefix?: string;
}) {
  return (
    <div className="text-sm leading-6">
      {content.split(/\r?\n/).map((text, i) => {
        const n = i + 1;
        const marked = !!highlight && n >= highlight[0] && n <= highlight[1];
        return (
          <div
            key={n}
            id={`${idPrefix}${n}`}
            className={`flex scroll-mt-24 gap-3 ${marked ? "-mx-2 rounded-sm bg-amber-100 px-2 dark:bg-amber-500/20" : ""}`}
          >
            <span aria-hidden className="w-7 shrink-0 select-none text-right text-xs leading-6 tabular-nums text-zinc-400">
              {n}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-words">{text || " "}</span>
          </div>
        );
      })}
    </div>
  );
}
