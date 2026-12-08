import { ElementIcon, elementKey, elementLabels } from "../../components/icons";
import type { Form } from "../catalog/schema";
import { elementOf } from "./present";

/** Frontline elements by primary element, most common first. Reserves do not count. */
export function frontlineBalance(forms: readonly (Form | undefined)[]) {
  const counts = new Map<string, number>();
  for (const form of forms)
    if (form) {
      const key = elementKey(elementOf(form));
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** One segmented bar and a legend, sized by how many frontline seats share each element. */
export function ElementBalance({
  balance,
}: {
  balance: readonly (readonly [string, number])[];
}) {
  if (balance.length === 0) return null;
  const text = balance
    .map(([key, n]) => `${elementLabels[key]} × ${n}`)
    .join(", ");
  return (
    <div
      className="mt-3 flex flex-col gap-1.5"
      role="img"
      aria-label={`Frontline balance: ${text}`}
    >
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {balance.map(([key, n]) => (
          <span
            key={key}
            className="h-full rounded-full"
            style={{
              flex: n,
              background: `var(--ef-el-${key}-fill)`,
              transition: "flex 560ms var(--ef-spring-settle)",
              transformOrigin: "left",
              animation: "ef-grow 520ms var(--ef-spring-settle) both",
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 font-sans text-[12px] font-medium text-text-2">
        {balance.map(([key, n]) => (
          <span key={key} className="inline-flex items-center gap-1.5">
            <ElementIcon element={key} size={13} />
            {elementLabels[key]} × {n}
          </span>
        ))}
      </div>
    </div>
  );
}
