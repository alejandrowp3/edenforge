import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage, PolicySection } from "../../../features/policy/page";

export const metadata: Metadata = {
  title: "Community guidelines · EdenForge",
  description:
    "What may be published in EdenForge teams, requests, proposals and videos, and what happens when it is not respected.",
};

export default function GuidelinesPage() {
  return (
    <PolicyPage
      title="Community guidelines"
      lead="EdenForge lets players publish teams, ask for strategy help and answer each other. These rules apply to everything other people can see: shared links, Strategy Requests, proposals and the videos attached to them."
    >
      <PolicySection id="respect" title="Be a good fellow traveller">
        <p>
          Write as you would to another player you respect. Disagree about
          strategy as much as you like; do not make it about the person.
          Remember that requests are often written by people who are new to the
          game.
        </p>
      </PolicySection>

      <PolicySection id="not-allowed" title="What is not allowed">
        <ul>
          <li>
            <strong>Harassment and abuse:</strong> insults, threats, hateful or
            demeaning language, or targeting a person or group.
          </li>
          <li>
            <strong>Inappropriate content</strong> in team names, notes, request
            titles and descriptions, proposals or aliases: sexual or graphically
            violent material, slurs, or anything illegal.
          </li>
          <li>
            <strong>Inappropriate videos:</strong> videos unrelated to Another
            Eden, or with content that would break these rules if it were
            written here.
          </li>
          <li>
            <strong>Spam:</strong> advertising, repeated or meaningless requests
            and proposals, account or item selling, and links meant to send
            people elsewhere.
          </li>
          <li>
            <strong>Personal information:</strong> yours or anyone else&rsquo;s,
            including real names, contact details and account credentials.
          </li>
          <li>
            <strong>Impersonation</strong> of another player, of EdenForge or of
            the makers of the game.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="sharing" title="Using public links fairly">
        <ul>
          <li>
            Do not use shared links, requests or proposals to host or pass along
            content that has nothing to do with the game.
          </li>
          <li>
            Do not create links, requests or accounts in bulk, automate the
            site, or try to get around its limits.
          </li>
          <li>
            Do not try to open, guess or collect other people&rsquo;s links, or
            republish something its author took down.
          </li>
          <li>
            If a requester hides your proposal or stops accepting your
            contributions, leave it there.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="moderation" title="Moderation">
        <p>
          EdenForge is moderated by its owner, by hand. Nothing is screened
          automatically and reports are read by one person, so there is no
          guaranteed response time.
        </p>
        <ul>
          <li>
            The person who made a request can hide a proposal and stop accepting
            contributions from its author on that request.
          </li>
          <li>
            The owner can take down a Strategy Request that breaks these rules,
            and can remove an account together with everything it published. A
            removed account&rsquo;s Cloud data is deleted.
          </li>
          <li>
            Serious or repeated abuse can lead to removal without warning.
          </li>
        </ul>
        <p>
          Taking something down does not recall copies or screenshots that other
          people already have.
        </p>
      </PolicySection>

      <PolicySection id="report" title="Reporting a problem">
        <p>
          If you see something that breaks these rules, go to{" "}
          <Link href="/contact">Contact</Link>. Shared pages have a{" "}
          <strong>Report or contact</strong> link at the bottom that takes you
          there with a reference for that page, so you do not need to copy the
          link. Send reports to the owner by private Reddit message, as described
          there; please do not post them in public.
        </p>
      </PolicySection>
    </PolicyPage>
  );
}
