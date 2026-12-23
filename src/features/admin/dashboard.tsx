import Link from "next/link";
import type { ReactNode } from "react";
import { Bone } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { RegistrationChart } from "./chart";
import { RefreshFrame, ThemeChoice } from "./controls";
import { asOf, size, whole } from "./format.ts";
import type { Overview } from "./model.ts";

const later = [
  "Users",
  "Public content and links",
  "Reports",
  "Controls",
  "Audit",
];
const eyebrow =
  "text-eyebrow font-semibold tracking-[0.14em] text-gold-ink uppercase";
const disclosure =
  "flex min-h-11 cursor-pointer items-center text-small font-semibold text-gold-ink";

/** The whole administration page. `null` is the error state; authority is already established when this renders. */
export function AdminDashboard({
  overview,
  loading,
}: {
  overview: Overview | null;
  loading?: boolean;
}) {
  return (
    <Shell>
      <RefreshFrame
        asOf={overview && asOf(overview.generatedAt)}
        loading={loading}
        skeleton={<Skeleton />}
      >
        {overview ? <Figures overview={overview} /> : <LoadError />}
      </RefreshFrame>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="ef-admin flex min-h-dvh flex-col lg:flex-row">
      <a
        href="#overview"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2"
      >
        Skip to the overview
      </a>
      {/* The column carries the background to the foot of the page; its content stays in view. */}
      <header className="border-b border-border bg-sunken lg:w-[232px] lg:shrink-0 lg:border-r lg:border-b-0">
        <div className="flex flex-col gap-2 px-4 py-2 lg:sticky lg:top-0 lg:max-h-dvh lg:gap-4 lg:overflow-y-auto lg:py-5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 lg:flex-col lg:items-start">
            <p>
              <span className={eyebrow}>Administration</span>{" "}
              <span className="text-small text-text-2">· Owner</span>
            </p>
            <Link
              href="/"
              prefetch={false}
              className="flex min-h-11 items-center text-small text-gold-ink underline underline-offset-4 lg:order-last"
            >
              Back to EdenForge
            </Link>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-col lg:items-stretch lg:gap-4">
            <nav aria-label="Administration">
              <a
                href="#overview"
                aria-current="page"
                className="flex min-h-11 items-center rounded-md border-l-[3px] border-text bg-surface px-3 font-semibold"
              >
                Overview
              </a>
            </nav>
            <div className="w-60 max-w-full lg:w-full">
              <ThemeChoice />
            </div>
          </div>
          <details className="lg:hidden">
            <summary className={disclosure}>
              Five more sections, not yet available
            </summary>
            <Later />
          </details>
          <div className="hidden lg:block">
            <p className="mb-1 text-small text-text-2">Not yet available</p>
            <Later />
          </div>
        </div>
      </header>
      <main id="overview" className="min-w-0 flex-1 p-4 md:p-6 lg:px-7">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-6">
          {children}
        </div>
      </main>
    </div>
  );
}

function Later() {
  return (
    <ul className="pb-2 text-small text-text-2">
      {later.map((name) => (
        <li key={name} className="py-1">
          {name}
        </li>
      ))}
    </ul>
  );
}

function Unavailable() {
  return (
    <span className="inline-block rounded-sm border border-dashed border-warning bg-surface px-2 py-0.5 font-sans text-small font-semibold text-warning">
      Unavailable
    </span>
  );
}

function Lead({
  title,
  value,
  note,
  primary,
}: {
  title: string;
  value: ReactNode;
  note: string;
  primary?: boolean;
}) {
  return (
    <div
      className={cn(
        "bg-surface p-3 lg:px-5 lg:py-4",
        primary && "col-span-2 border-t-[3px] border-owned sm:col-span-1",
      )}
    >
      <h2 className="text-h3 font-semibold">{title}</h2>
      <p
        className={cn(
          "my-1 font-sans font-numeric font-medium",
          primary ? "text-display" : "text-stat",
        )}
      >
        {value}
      </p>
      <p className="text-meta text-text-2">{note}</p>
    </div>
  );
}

function Registered({ overview }: { overview: Overview }) {
  const registrations = overview.registrations;
  const shown = registrations.available ? registrations : null;
  const figure = (value: number | null | undefined) =>
    !shown ? <Unavailable /> : value == null ? "—" : whole(value);
  return (
    <>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
        <Lead
          primary
          title="Registered users"
          value={figure(shown?.total)}
          note="Accounts with the sign-in provider. Not a measure of activity."
        />
        <Lead
          title="Today, so far"
          value={figure(shown?.today)}
          note="Partial day: new since 00:00 UTC"
        />
        <Lead
          title="Yesterday"
          value={figure(shown?.yesterday)}
          note={
            shown && shown.yesterday === null
              ? "Nobody had registered by then"
              : "Complete day: new registrations"
          }
        />
      </div>
      <div>
        {!shown ? (
          <p className="rounded-md border border-dashed border-warning bg-surface p-4 text-small">
            Registration figures are unavailable: the sign-in provider&rsquo;s
            user table could not be read. This is not zero.
          </p>
        ) : shown.daily.length ? (
          <RegistrationChart
            daily={shown.daily}
            last7={shown.last7}
            last30={shown.last30}
          />
        ) : (
          <section>
            <h2 className="font-serif text-h2">New registrations</h2>
            <p className="text-small text-text-2">
              {shown.total
                ? "No registrations in the last 30 days."
                : "No registrations yet."}
            </p>
          </section>
        )}
        <Meaning
          items={[
            [
              "Registered users",
              "Accounts that exist with the sign-in provider, without those whose EdenForge data was purged. Not a measure of activity.",
            ],
            [
              "Today and yesterday",
              "Accounts created on that UTC day, counted only if they still exist. Today is not over.",
            ],
            [
              "Last 7 and 30 days",
              "UTC days including today. Days before the first registration are absent, not zero.",
            ],
          ]}
        />
      </div>
    </>
  );
}

function Meaning({ items }: { items: [string, string][] }) {
  return (
    <details>
      <summary className={disclosure}>What these mean</summary>
      <dl className="flex flex-col gap-2 pb-2 text-small">
        {items.map(([term, text]) => (
          <div key={term}>
            <dt className="font-semibold">{term}</dt>
            <dd className="text-text-2">{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Table({
  title,
  columns = ["Count"],
  rows,
  meaning,
}: {
  title: string;
  columns?: string[];
  rows: [string, ...number[]][];
  meaning: [string, string][];
}) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 font-semibold">{title}</h3>
      <table className="w-full text-small">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-1 text-left font-semibold">
              <span className="sr-only">Measure</span>
            </th>
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className="py-1 pl-2 text-right text-meta font-semibold text-text-2"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, ...values]) => (
            <tr key={label} className="border-b border-border">
              <th scope="row" className="py-1.5 text-left font-normal">
                {label}
              </th>
              {values.map((value, column) => (
                <td
                  key={column}
                  className="py-1.5 pl-2 text-right text-body font-semibold font-numeric"
                >
                  {whole(value)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <Meaning items={meaning} />
    </div>
  );
}

function Figures({ overview }: { overview: Overview }) {
  const { collectionLinks, teamLinks, strategyRequests, proposals } = overview;
  return (
    <>
      <Registered overview={overview} />
      <section
        aria-labelledby="totals-heading"
        className="border-t border-border-deco pt-4"
      >
        <h2 id="totals-heading" className="font-serif text-h2">
          Totals
        </h2>
        <p className="mb-3 text-small text-text-2">
          As they stand now. No daily history, so no change is shown.
        </p>
        <div className="grid items-start gap-6 md:grid-cols-2 min-[1500px]:grid-cols-4">
          <Table
            title="Cloud"
            rows={[
              [
                "Accounts using Cloud collections",
                overview.cloudCollections.accounts,
              ],
              ["Cloud teams", overview.teams.teams],
              ["Accounts with at least one team", overview.teams.accounts],
            ]}
            meaning={[
              [
                "Cloud collections",
                "Accounts with a collection saved to the Cloud. It does not say when they last used it.",
              ],
              [
                "Cloud teams",
                "Teams saved to the Cloud now, and who holds them.",
              ],
            ]}
          />
          <div className="min-w-0">
            <Table
              title="Published links"
              columns={["Active", "Revoked", "Expired"]}
              rows={[
                [
                  "Collection links",
                  collectionLinks.active,
                  collectionLinks.revoked,
                  collectionLinks.expired,
                ],
                [
                  "Team links",
                  teamLinks.active,
                  teamLinks.revoked,
                  teamLinks.expired,
                ],
              ]}
              meaning={[
                [
                  "Link states",
                  "Revoked: turned off. Expired: past its end date and not revoked. Active: the rest. Old revoked and expired collection links are pruned, so these are not lifetime totals.",
                ],
                [
                  "Active public links",
                  "Active collection links, active team links and open Strategy Requests together.",
                ],
              ]}
            />
            <p className="flex justify-between border-b border-border py-1.5 text-small">
              <span>Active public links</span>
              <strong className="text-body font-numeric">
                {whole(overview.activePublicLinks)}
              </strong>
            </p>
            <p className="pt-1 text-meta text-text-2">
              {whole(collectionLinks.active)} + {whole(teamLinks.active)} +{" "}
              {whole(strategyRequests.open)} open requests
            </p>
          </div>
          <Table
            title="Strategy Requests"
            rows={[
              ["Open", strategyRequests.open],
              ["Closed", strategyRequests.closed],
              ["Expired", strategyRequests.expired],
            ]}
            meaning={[
              [
                "Request states",
                "Closed by the owner. Expired: still open but past its end date. Open: the rest.",
              ],
            ]}
          />
          <Table
            title="Proposals"
            rows={[
              ["Total", proposals.total],
              ["Active", proposals.active],
              ["Withdrawn", proposals.withdrawn],
              ["Hidden (within the total)", proposals.hidden],
            ]}
            meaning={[
              [
                "Proposals",
                "Answers sent to Strategy Requests. Active and withdrawn add up to the total. Hidden ones are counted in either, not in addition.",
              ],
            ]}
          />
        </div>
      </section>
      <section aria-labelledby="infrastructure-heading">
        <h2 id="infrastructure-heading" className="mb-2 font-serif text-h2">
          Infrastructure
        </h2>
        <div className="flex flex-wrap gap-3">
          <div className="flex-1 basis-52 rounded-md border border-border bg-surface p-3">
            <p className={eyebrow}>Measured here</p>
            <h3 className="mt-1 font-semibold">Database size (logical)</h3>
            <p className="my-1 font-sans text-stat font-numeric font-medium">
              {size(overview.database.logicalBytes)}
            </p>
            <p className="text-meta text-text-2">
              What PostgreSQL reports for this database. Not what the hosting
              provider meters or bills.
            </p>
          </div>
          <div className="flex-1 basis-64 rounded-md border border-dashed border-border-control p-3">
            <p className={eyebrow}>Not measured here</p>
            <h3 className="mt-1 font-semibold">Provider quotas</h3>
            <p className="text-meta text-text-2">
              Storage, compute and transfer limits are not available to
              EdenForge. Read them at the providers.
            </p>
            <div className="flex flex-wrap gap-x-4">
              {[
                ["Open Neon console", "https://console.neon.tech"],
                ["Open Vercel dashboard", "https://vercel.com/dashboard"],
              ].map(([label, href]) => (
                <a
                  key={href}
                  href={href}
                  rel="noreferrer"
                  className="flex min-h-11 items-center gap-1 text-small text-gold-ink underline underline-offset-4"
                >
                  {label} <span aria-hidden="true">↗</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function LoadError() {
  return (
    <div
      role="alert"
      className="rounded-md border border-error bg-surface p-4 text-body"
    >
      <p className="font-semibold">The overview could not be loaded.</p>
      <p className="text-small text-text-2">
        Nothing was changed. Use Refresh to try again.
      </p>
    </div>
  );
}

function Skeleton() {
  // The overview with its own headings and its figures still to come. Every table has fixed rows, so none is a count.
  return (
    <div
      aria-hidden="true"
      data-skeleton
      className="ef-skeleton flex flex-col gap-6"
    >
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
        <Lead
          primary
          title="Registered users"
          value={<Bone kind="line" className="w-24" />}
          note="Accounts with the sign-in provider. Not a measure of activity."
        />
        <Lead
          title="Today, so far"
          value={<Bone kind="line" className="w-12" />}
          note="Partial day: new since 00:00 UTC"
        />
        <Lead
          title="Yesterday"
          value={<Bone kind="line" className="w-12" />}
          note="Complete day: new registrations"
        />
      </div>
      <div className="flex flex-col gap-3">
        <h2 className="font-serif text-h2">New registrations</h2>
        <Bone kind="plate" className="h-[350px] rounded-md" />
      </div>
      <div className="border-t border-border-deco pt-4">
        <h2 className="font-serif text-h2">Totals</h2>
        <Bone kind="line" className="mb-3 w-[min(420px,90%)] text-small" />
        <div className="grid items-start gap-6 md:grid-cols-2 min-[1500px]:grid-cols-4">
          {(
            [
              ["Cloud", 3],
              ["Published links", 3],
              ["Strategy Requests", 3],
              ["Proposals", 4],
            ] as const
          ).map(([title, rows]) => (
            <div key={title} className="min-w-0 pb-11">
              <h3 className="mb-1 font-semibold">{title}</h3>
              {Array.from({ length: rows + 1 }, (_, row) => (
                <span
                  key={row}
                  className="flex items-center justify-between gap-6 border-b border-border py-1.5 text-body"
                >
                  <Bone
                    kind="line"
                    className={cn("text-small", row ? "w-3/5" : "w-0")}
                  />
                  <Bone kind="line" className="w-9 text-small" />
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
