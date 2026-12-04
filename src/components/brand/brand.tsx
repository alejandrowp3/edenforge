import { wordmarkPath, wordmarkWidth } from "./wordmark-path";

/** The hourglass symbol. `gold` draws the strokes in gold-ink as the sidebar and app bar do. */
export function Symbol({
  size = 32,
  gold = false,
  className,
}: {
  size?: number;
  gold?: boolean;
  className?: string;
}) {
  const ink = gold ? "var(--ef-gold-ink)" : "var(--ef-text)";
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <circle
          cx="24"
          cy="24"
          r="21"
          stroke="var(--ef-border-deco)"
          strokeWidth="2"
        />
        <circle
          cx="24"
          cy="24"
          r="17.5"
          stroke="var(--ef-border-deco)"
          strokeWidth="0.75"
          opacity="0.55"
        />
        <path d="M14.5 10.5h19M14.5 37.5h19" stroke={ink} strokeWidth="2.4" />
        <path
          d="M16.5 11 24 24l7.5-13M16.5 37 24 24l7.5 13"
          stroke={ink}
          strokeWidth="1.7"
        />
      </g>
      <path
        d="M20.6 18.2h6.8L24 23.6zM24 26.2l6.2 10.4H17.8z"
        fill="var(--ef-gold)"
      />
      <path d="M24 3.2l1.6 1.6L24 6.4l-1.6-1.6z" fill="var(--ef-border-deco)" />
    </svg>
  );
}

/** Symbol plus outlined wordmark. Height scales the whole lockup. */
export function Lockup({
  height = 36,
  className,
}: {
  height?: number;
  className?: string;
}) {
  const width = 58 + wordmarkWidth;
  return (
    <svg
      viewBox={`0 0 ${width} 48`}
      height={height}
      width={(height * width) / 48}
      role="img"
      aria-label="EdenForge"
      className={className}
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <circle
          cx="24"
          cy="24"
          r="21"
          stroke="var(--ef-border-deco)"
          strokeWidth="2"
        />
        <circle
          cx="24"
          cy="24"
          r="17.5"
          stroke="var(--ef-border-deco)"
          strokeWidth="0.75"
          opacity="0.55"
        />
        <path
          d="M14.5 10.5h19M14.5 37.5h19"
          stroke="var(--ef-text)"
          strokeWidth="2.4"
        />
        <path
          d="M16.5 11 24 24l7.5-13M16.5 37 24 24l7.5 13"
          stroke="var(--ef-text)"
          strokeWidth="1.7"
        />
      </g>
      <path
        d="M20.6 18.2h6.8L24 23.6zM24 26.2l6.2 10.4H17.8z"
        fill="var(--ef-border-deco)"
      />
      <path
        transform="translate(58 33.5)"
        fill="var(--ef-text)"
        d={wordmarkPath}
      />
    </svg>
  );
}
