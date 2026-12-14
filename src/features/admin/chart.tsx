"use client";

import { useState } from "react";
import { SegmentedControl } from "../../components/ui/fields";
import { cn } from "../../lib/cn";
import { shortDay, whole } from "./format.ts";
import type { Registrations } from "./model.ts";

/** Three equal steps of 1, 2 or 5 times a power of ten that hold the tallest day. */
function step(tallest: number) {
  for (let power = 1; ; power *= 10)
    for (const unit of [1, 2, 5])
      if (unit * power * 3 >= tallest) return unit * power;
}

export function RegistrationChart({
  daily,
  last7,
  last30,
}: Pick<Registrations, "daily" | "last7" | "last30">) {
  const [range, setRange] = useState<"7" | "30">("30");
  // Ends today. Days before the first registration are absent, so there may be fewer than asked.
  const days = daily.slice(-Number(range));
  const total = range === "7" ? last7 : last30;
  const each = step(Math.max(1, ...days.map((day) => day.count)));
  const top = each * 3;
  const today = days.at(-1)!;
  const few = days.length <= 7;
  return (
    <section aria-labelledby="registrations-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            id="registrations-heading"
            className="font-serif text-h2 font-normal"
          >
            New registrations
          </h2>
          <p className="text-small text-text-2">
            Last 7 days <strong>{whole(last7)}</strong> · Last 30 days{" "}
            <strong>{whole(last30)}</strong>
          </p>
        </div>
        <SegmentedControl
          label="Chart range"
          value={range}
          onChange={setRange}
          className="w-44"
          options={[
            { value: "7", label: "7 days" },
            { value: "30", label: "30 days" },
          ]}
        />
      </div>
      <div
        role="img"
        aria-label={`New registrations per UTC day from ${shortDay(days[0].day)} to ${shortDay(today.day)}: ${whole(total)} in total, ${whole(today.count)} today so far.`}
        className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-1.5"
      >
        <div className="relative h-36 text-caption text-text-2 lg:h-48">
          {[0, 1, 2, 3].map((line) => (
            <span
              key={line}
              className="absolute right-0 translate-y-1/2 leading-none"
              style={{ bottom: `${(line / 3) * 100}%` }}
            >
              {whole(line * each)}
            </span>
          ))}
        </div>
        <div
          className={cn(
            "relative flex h-36 items-end border-b border-border-control lg:h-48",
            few ? "gap-2" : "gap-[3px]",
          )}
        >
          {[1, 2, 3].map((line) => (
            <div
              key={line}
              className="absolute inset-x-0 border-t border-border"
              style={{ bottom: `${(line / 3) * 100}%` }}
            />
          ))}
          {days.map((day) => (
            <div
              key={day.day}
              className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            >
              {(few || day === today) && (
                <span className="text-caption text-text-2">
                  {whole(day.count)}
                </span>
              )}
              <div
                className={cn(
                  "w-full max-w-12 rounded-t-[3px]",
                  day === today
                    ? "border-2 border-b-0 border-owned"
                    : "bg-owned",
                )}
                style={{ height: `${(day.count / top) * 90}%` }}
              />
            </div>
          ))}
        </div>
        <div
          className={cn(
            "col-start-2 flex justify-between pt-1 text-caption text-text-2",
            few && "gap-2 *:flex-1 *:text-center",
          )}
        >
          {few ? (
            days.map((day) => (
              <span key={day.day}>
                {day === today ? "Today" : new Date(day.day).getUTCDate()}
              </span>
            ))
          ) : (
            <>
              <span>{shortDay(days[0].day)}</span>
              <span>{shortDay(days[Math.floor(days.length / 2)].day)}</span>
              <span>Today, {shortDay(today.day)}</span>
            </>
          )}
        </div>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-meta text-text-2">
        <span
          aria-hidden="true"
          className="inline-block size-2.5 border-2 border-b-0 border-owned"
        />
        Outlined: today, so far.
      </p>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-small font-semibold text-gold-ink">
          View as table
        </summary>
        <table className="w-full max-w-sm text-small">
          <caption className="sr-only">New registrations per UTC day</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="py-1 font-semibold">
                Day (UTC)
              </th>
              <th scope="col" className="py-1 text-right font-semibold">
                New registrations
              </th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.day} className="border-b border-border">
                <th scope="row" className="py-1 text-left font-normal">
                  {shortDay(day.day)}
                  {day === today && " (today, so far)"}
                </th>
                <td className="py-1 text-right font-numeric">
                  {whole(day.count)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
