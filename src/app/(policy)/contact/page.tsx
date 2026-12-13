import type { Metadata } from "next";
import Link from "next/link";
import {
  ownerReddit,
  ownerRedditMessageUrl,
  ownerRedditUrl,
} from "../../../features/policy/contact";
import { PolicyPage, PolicySection } from "../../../features/policy/page";
import { ReportReference } from "../../../features/policy/report";

export const metadata: Metadata = {
  title: "Contact and reporting · EdenForge",
  description:
    "How to report content on EdenForge or reach its owner about your account.",
};

export default function ContactPage() {
  const reddit = (
    <a href={ownerRedditUrl} rel="noreferrer">
      u/{ownerReddit}
    </a>
  );
  return (
    <PolicyPage
      title="Contact and reporting"
      lead="EdenForge is run by one person. There is no report queue or support desk: messages are read by hand, and there is no guaranteed response time."
    >
      <PolicySection id="channels" title="Where to write">
        <p>
          <strong>Reddit is the only way to reach EdenForge for now.</strong>{" "}
          Send a private message or chat to {reddit}, the owner&rsquo;s account.{" "}
          <a href={ownerRedditMessageUrl} rel="noreferrer">
            Send a message on Reddit
          </a>
          ; Reddit may deliver it as a chat.
        </p>
        <p>Use it for:</p>
        <ul>
          <li>general feedback, bug reports and suggestions;</li>
          <li>
            catalog corrections, with a link to where the correct information can
            be seen;
          </li>
          <li>reports about shared content;</li>
          <li>privacy questions and account requests;</li>
          <li>
            rights-holder inquiries, saying which material and on whose behalf
            you are writing.
          </li>
        </ul>
        <p>
          <strong>
            Never post private information, account details or a deletion
            request
          </strong>{" "}
          in a public post or comment. No subreddit is an EdenForge support
          service, so please do not send EdenForge requests to its moderators.
        </p>
        <p data-contact="limitation">
          If you do not use Reddit, or Reddit does not let you message that
          account, EdenForge has no other private channel at present.
        </p>
      </PolicySection>

      <PolicySection id="report" title="Report shared content">
        <ReportReference />
        <p>
          Send the reference in a private Reddit message to {reddit}, together
          with one sentence saying which rule in the{" "}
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
          of your Cloud data, send a private Reddit message to {reddit}.
        </p>
        <p>
          Before anything is deleted or disclosed, the owner has to be satisfied
          that the request comes from the account&rsquo;s holder.{" "}
          <strong>
            A Reddit name does not show that you own an EdenForge account
          </strong>
          , so expect to be asked for more. There is no fixed procedure for that
          yet; it is worked out case by case.{" "}
          <strong>
            Never send a password, session cookie or sign-in code
          </strong>
          ; you will not be asked for one. What deletion covers is described in
          the <Link href="/privacy#choices">Privacy notice</Link>.
        </p>
      </PolicySection>

    </PolicyPage>
  );
}
