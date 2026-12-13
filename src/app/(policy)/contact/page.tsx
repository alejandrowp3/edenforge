import type { Metadata } from "next";
import Link from "next/link";
import { contactEmail, issueTracker } from "../../../features/policy/contact";
import { PolicyPage, PolicySection } from "../../../features/policy/page";
import { ReportReference } from "../../../features/policy/report";

export const metadata: Metadata = {
  title: "Contact and reporting · EdenForge",
  description:
    "How to report content on EdenForge or reach its owner about your account.",
};

export default function ContactPage() {
  const email = contactEmail();
  return (
    <PolicyPage
      title="Contact and reporting"
      lead="EdenForge is run by one person. There is no report queue or support desk: messages are read by hand, and there is no guaranteed response time."
    >
      <PolicySection id="channels" title="Two channels, for different things">
        <ul>
          <li>
            <strong>Private email</strong>, for reports about content, privacy
            questions and account requests:{" "}
            {email ? (
              <a href={`mailto:${email}`}>{email}</a>
            ) : (
              <span data-contact="unset">
                not available yet. A private address is being set up and will
                appear here. Until then EdenForge has no private channel.
              </span>
            )}
          </li>
          <li>
            <strong>Public issue tracker</strong>, for bugs and suggestions
            only:{" "}
            <a href={issueTracker} rel="noreferrer">
              EdenForge on GitHub
            </a>
            . It needs a GitHub account and{" "}
            <strong>everything written there is public</strong>. Do not use it
            for reports about a person or a link, for account requests, or for
            anything containing personal information.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="report" title="Report shared content">
        <ReportReference />
        <p>
          {email ? "Email" : "When the private address is available, email"} the
          reference together with one sentence saying which rule in the{" "}
          <Link href="/guidelines">Community guidelines</Link> the page breaks.
          You do not need to send the link or quote the content.
        </p>
        <p>
          Creating a reference sends nothing: it is calculated in your browser
          from the link. Opening a hosted shared link is different: your browser
          sends the link&rsquo;s key to EdenForge so the page can load. A guest
          snapshot link is read entirely in your browser and sends nothing; it
          has no reference, because EdenForge does not store it and cannot take
          it down.
        </p>
      </PolicySection>

      <PolicySection id="account" title="Account and privacy requests">
        <p>
          To ask for your account to be deleted, or to ask what can be provided
          of your Cloud data,{" "}
          {email
            ? "write to the private address above."
            : "you will be able to write to the private address once it is listed above."}{" "}
          <strong>Never post such a request in a public issue.</strong>
        </p>
        <p>
          Before anything is deleted or disclosed, the owner has to be satisfied
          that the request comes from the account&rsquo;s holder. There is no
          fixed procedure for that yet; it is worked out by email, case by case.
          What deletion covers is described in the{" "}
          <Link href="/privacy#choices">Privacy notice</Link>.
        </p>
      </PolicySection>

      <PolicySection id="other" title="Bugs, ideas and rights holders">
        <p>
          Bug reports and suggestions are welcome on the issue tracker. Rights
          holders with a concern about artwork or other material can use either
          channel; please say which material and on whose behalf you are
          writing.
        </p>
      </PolicySection>
    </PolicyPage>
  );
}
