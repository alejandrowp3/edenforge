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
      lead="EdenForge is run by one person. There is no report queue or support desk yet: messages are read by hand, and there is no guaranteed response time."
    >
      <PolicySection id="channels" title="How to reach the owner">
        <ul>
          {email && (
            <li>
              <strong>Email:</strong> <a href={`mailto:${email}`}>{email}</a>
            </li>
          )}
          <li>
            <strong>Public issue tracker:</strong>{" "}
            <a href={issueTracker} rel="noreferrer">
              EdenForge on GitHub
            </a>
            . It needs a GitHub account, and{" "}
            <strong>everything written there is public</strong>.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="report" title="Report shared content">
        <ReportReference />
        <p>Then send:</p>
        <ul>
          <li>the reference, if you have one;</li>
          <li>
            which rule in the{" "}
            <Link href="/guidelines">Community guidelines</Link> it breaks, in a
            sentence.
          </li>
        </ul>
        <p>
          <strong>Do not post the link itself</strong> in public, and do not
          quote the offending text: the reference is enough. A guest snapshot
          link has no reference, because EdenForge does not store it and cannot
          take it down.
        </p>
      </PolicySection>

      <PolicySection id="account" title="Account and data requests">
        <p>
          To delete your account, or to ask for a copy of your Cloud data,{" "}
          {email ? "write to the address above or open" : "open"} an issue
          saying only that you have an account request.{" "}
          <strong>
            Do not include your email address, account details, passwords or
            links in a public issue.
          </strong>{" "}
          The owner will arrange a private way to confirm the account is yours
          before anything is changed. The steps are described in the{" "}
          <Link href="/privacy#choices">Privacy notice</Link>.
        </p>
      </PolicySection>

      <PolicySection id="other" title="Bugs, ideas and takedown requests">
        <p>
          Bug reports and suggestions are welcome on the issue tracker. Rights
          holders with a concern about artwork or other material can use the
          same channels; please say which material and on whose behalf you are
          writing.
        </p>
      </PolicySection>
    </PolicyPage>
  );
}
