import type { Segment } from "~/utils/segments";

/** Token ids. `data-token` links each id to its segment in the editor. */
export function TokenViewer(props: { segments: Segment[] | undefined }) {
  const ids = (props.segments ?? []).flatMap((segment, segmentIdx) =>
    segment.tokens.map((token) => ({ ...token, segmentIdx }))
  );

  return (
    <pre className="min-h-[256px] max-w-[100vw] overflow-auto whitespace-pre-wrap break-words rounded-md border bg-slate-50 p-4 font-mono text-sm leading-6 shadow-sm">
      {ids.map((token, i) => (
        <span key={token.idx}>
          <span data-token={token.segmentIdx}>{token.id}</span>
          {i < ids.length - 1 && ", "}
        </span>
      ))}
    </pre>
  );
}
