/** The sheet's backdrop: nebula light, a faint lattice and two slow gilded wheels. Original drawing, decoration only. */
const spokes = Array.from({ length: 8 }, (_, i) => i * 45);

function Wheel({ className }: { className: string }) {
  return (
    <svg
      className={"gear " + className}
      viewBox="-200 -200 400 400"
      fill="none"
      stroke="currentColor"
    >
      {/* The gilded band with its dark ember face, under the engraving. */}
      <circle r="62" className="ember" strokeWidth="76" />
      <circle r="183" strokeWidth="26" strokeOpacity="0.45" />
      <circle r="196" strokeWidth="3" />
      <circle r="184" strokeWidth="12" strokeDasharray="3 16.3" />
      <circle r="170" strokeWidth="5" />
      <circle r="140" strokeWidth="1.5" />
      <circle r="132" strokeWidth="9" strokeDasharray="1.5 8.9" />
      <circle r="62" strokeWidth="4" />
      <circle r="46" strokeWidth="1.5" />
      {spokes.map((angle) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <path
            d="M-9-62 0-168 9-62Z"
            fill="currentColor"
            fillOpacity="0.35"
            strokeWidth="1.5"
          />
          <path d="M0-118 8-105 0-92-8-105Z" fill="currentColor" />
          <circle cy="-153" r="5" />
        </g>
      ))}
    </svg>
  );
}

export const nightSky = (
  <div className="night" aria-hidden="true">
    <Wheel className="gear-a" />
    <Wheel className="gear-b" />
  </div>
);
