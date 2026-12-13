import type { Metadata } from "next";
import Link from "next/link";
import { issueTracker } from "../../../features/policy/contact";
import {
  communitySources,
  creditFacts,
  longDate,
  officialSources,
  repository,
  type CreditSource,
} from "../../../features/policy/credits";
import { PolicyPage, PolicySection } from "../../../features/policy/page";

export const metadata: Metadata = {
  title: "Sources and credits · EdenForge",
  description:
    "Where EdenForge's catalog comes from, what has and has not been checked, and who the artwork belongs to.",
};

function SourceList({ sources }: { sources: CreditSource[] }) {
  return (
    <ul>
      {sources.map((source) => (
        <li key={source.name}>
          <a href={source.href} rel="noreferrer">
            {source.name}
          </a>
          : {source.note}
        </li>
      ))}
    </ul>
  );
}

export default function CreditsPage() {
  const facts = creditFacts();
  return (
    <PolicyPage
      title="Sources and credits"
      lead={
        <>
          EdenForge is a free, unofficial fan project for{" "}
          <em>Another Eden: The Cat Beyond Time and Space</em>. It is not
          affiliated with, endorsed by or sponsored by WFS or any other rights
          holder. <em>Another Eden</em> and its characters, names and artwork
          belong to their respective owners.
        </>
      }
    >
      <PolicySection id="coverage" title="What the catalog covers">
        <ul>
          <li>
            <strong>
              {facts.forms} playable forms of {facts.characters} characters
            </strong>{" "}
            and <strong>{facts.sidekicks} Sidekick entries</strong>. This is not
            the whole game: many 3★ and 4★ forms and some Sidekicks are not
            included, and anything released after the review may be missing.
          </li>
          <li>
            Catalog last reviewed:{" "}
            <strong>{longDate(facts.catalogReviewed)}</strong>. The review was
            partial.
          </li>
          <li>
            Latest partial check of individual entries:{" "}
            <strong>{longDate(facts.latestCheck)}</strong>.
          </li>
          <li>
            Global game version the review looked at:{" "}
            <strong>{facts.gameVersion}</strong>. This names a version of the
            game. It does not mean the catalog is complete or correct for it.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="accuracy" title="What is confirmed and what is not">
        <ul>
          <li>
            <strong>Stellar Awakening</strong> can be recorded on{" "}
            {facts.stellarOffered} forms. {facts.stellarQuoted} of them have the
            official announcement quoted in the catalog records; the rest come
            from earlier catalog work and have not been checked again one by one.
          </li>
          <li>
            For {facts.stellarUnknown} forms, Stellar Awakening is{" "}
            <strong>not confirmed</strong>. That means unknown, not unavailable.
          </li>
          <li>
            Star ranks, elements, weapons, armour and personality tags can be
            missing, partial or wrong. They have not all been verified.
          </li>
        </ul>
        <p>Check the game itself before spending resources on a character.</p>
      </PolicySection>

      <PolicySection id="official" title="Official sources">
        <p>Published by the game&rsquo;s makers or on their behalf:</p>
        <SourceList sources={officialSources} />
      </PolicySection>

      <PolicySection id="community" title="Community sources">
        <p>
          The work of players and fan sites, cited in the catalog records. None
          of them is official, and none of them endorses EdenForge.
        </p>
        <SourceList sources={communitySources} />
        <p>
          The{" "}
          <a href="https://anothereden.wiki/" rel="noreferrer">
            Another Eden Wiki
          </a>
          , written by its community contributors, was also consulted during
          research to find gaps and mistakes. The catalog does not include a
          dataset copied from it.
        </p>
        <p>
          AI assistants helped build EdenForge and gather research. What an AI
          tool says is not treated as a source of game facts.
        </p>
      </PolicySection>

      <PolicySection id="artwork" title="Character artwork">
        <p>
          Character portraits are game artwork owned by the game&rsquo;s rights
          holders. EdenForge obtained them from{" "}
          <a href="https://anothertier.com/" rel="noreferrer">
            Another Tier
          </a>
          .{" "}
          <strong>
            Permission to redistribute them has not been obtained from the rights
            holders.
          </strong>{" "}
          A rights holder who wants material removed can{" "}
          <Link href="/contact">get in touch</Link>.
        </p>
      </PolicySection>

      <PolicySection id="corrections" title="Found a mistake?">
        <p>
          Report it on the{" "}
          <a href={issueTracker} rel="noreferrer">
            public issue tracker
          </a>{" "}
          with a link to where the correct information can be seen. Corrections
          are checked against a source before the catalog changes. The tracker is
          public; anything private belongs on the{" "}
          <Link href="/contact">Contact page</Link>.
        </p>
      </PolicySection>

      <PolicySection id="design" title="Design and code">
        <p>
          The typefaces are Marcellus and Source Sans 3, both under the SIL Open
          Font License 1.1. Some interface icons are from Lucide (ISC licence).
          The{" "}
          <a href={repository} rel="noreferrer">
            source code is on GitHub
          </a>
          .
        </p>
      </PolicySection>
    </PolicyPage>
  );
}
