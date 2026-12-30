import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage, PolicySection } from "../../../features/policy/page";
import { UsageChoice } from "../../../features/usage/choice";

export const metadata: Metadata = {
  title: "Privacy · EdenForge",
  description:
    "What EdenForge stores, where it is kept, what a shared link shows and how to ask for deletion.",
};

export default function PrivacyPage() {
  return (
    <PolicyPage
      title="Privacy notice"
      lead="EdenForge is a free fan-made companion for Another Eden, run by one person as a public beta. This page describes in plain words what the site stores, where, and what other people can see, as it works today. It is not a legal compliance statement and makes no promises about the future."
    >
      <PolicySection id="summary" title="In short">
        <ul>
          <li>
            <strong>You do not need an account.</strong> The Collection, the
            Team Builder and collection snapshot links work fully as a guest.
            Everything you enter there stays in your browser, and EdenForge
            never receives it.
          </li>
          <li>
            An account is only for saving to the Cloud, publishing links you can
            revoke, and asking for help with a Strategy Request. You can send a
            team to someone who asked{" "}
            <a href="#guest-teams">without an account</a>, unless they turned
            that off.
          </li>
          <li>
            <strong>There is no email field.</strong> You sign in with Google,
            which gives the sign-in service your name and email. EdenForge reads
            them only to show who is signed in. Its own database keeps your
            account ID, not your name or email. EdenForge sends no emails.
          </li>
          <li>
            <strong>No advertising and no cookies for statistics.</strong>{" "}
            EdenForge counts visits and a few actions, without your name or
            anything you enter, and{" "}
            <a href="#statistics">you can turn that off</a>. Your data is not
            sold or shared with advertisers.
          </li>
          <li>
            You can delete your teams, links and requests yourself. Deleting the
            whole account is done by hand through{" "}
            <Link href="/contact">Contact</Link>, because there is no button for
            it yet.
          </li>
          <li>
            The site is run by one person, who as the operator can technically
            reach the database. Data sits with the providers listed below,
            Vercel and Neon, and PostHog for the statistics, under their own
            security and policies.
          </li>
        </ul>
        <p>The details follow, including the limits and what we do not know.</p>
      </PolicySection>

      <PolicySection id="guest" title="Using EdenForge as a guest">
        <p>
          Without signing in, your collection, your teams, your view settings
          and your theme are saved in <strong>this browser only</strong>, in its
          local storage. EdenForge receives them only if you later sign in and
          choose to import or publish them. Clearing the browser&rsquo;s site
          data removes them, and nobody can restore them for you, so use{" "}
          <strong>Export</strong> in Collection and <strong>Back up</strong> in
          Team Builder if they matter to you.
        </p>
        <p>
          A guest can create a collection snapshot link. That link contains the
          snapshot itself; EdenForge keeps no copy and{" "}
          <strong>cannot revoke it</strong>. Anyone who has the link can open
          it.
        </p>
      </PolicySection>

      <PolicySection id="guest-teams" title="Sending a team without an account">
        <p>
          When you answer a Strategy Request without signing in, the team you
          press <strong>Send</strong> on is stored in the EdenForge database.
        </p>
        <ul>
          <li>
            <strong>What is stored:</strong> the characters you picked, the gear
            you gave them and the explanation if you wrote one, the dates, and a
            name EdenForge gives you, such as &ldquo;Guest 4F2A&rdquo;. No name,
            email or IP address is stored with it.
          </li>
          <li>
            <strong>Who can read it:</strong> the person who asked, and you from
            the same browser.
          </li>
          <li>
            <strong>How the browser is recognised:</strong> it keeps a random
            key for that one request in its local storage, sent only when you
            open, send, change or take back your team there. EdenForge stores a
            one-way fingerprint of it, not the key, and it is different for
            every request.
          </li>
          <li>
            <strong>Taking it back:</strong> use <strong>Take it back</strong>{" "}
            on the same page while the request is open. It erases the
            characters, their gear and the explanation from the database. If you
            clear this site&rsquo;s data the key is gone and nobody can give you
            access again; ask through <Link href="/contact">Contact</Link> to
            have the team removed. It is also removed when the request is
            deleted.
          </li>
          <li>
            <strong>Automated senders:</strong> to keep them out, Vercel, which
            hosts the site, checks your browser when you send. This runs in the
            background without a puzzle, and only on pages where a team can be
            sent without an account.
          </li>
        </ul>
        <p>
          The characters you pick, their gear and the text you write before
          sending stay in your browser. If you sign in on that page, they move
          to your account&rsquo;s draft in the same browser.
        </p>
      </PolicySection>

      <PolicySection id="account" title="Signing in">
        <p>
          Sign-in uses your Google account through Neon Auth, the sign-in
          service of our database provider. Neon Auth keeps your account record:
          an account ID, the name and email address Google provides, and your
          sign-in sessions.
        </p>
        <ul>
          <li>
            EdenForge reads your account ID, name and email to show you who is
            signed in. Its own database tables store{" "}
            <strong>only the account ID</strong>; your name, email and picture
            are not copied into them.
          </li>
          <li>
            Staying signed in uses cookies set for that purpose; one of them
            holds your session details, including name and email, for a short
            time. EdenForge sets no advertising or analytics cookies. Google and
            Neon Auth may set their own cookies on their own sites while you
            sign in.
          </li>
          <li>
            Signing out ends the session in this browser. It does not delete
            your Cloud data, and anything you saved as a guest stays in the
            browser.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="cloud" title="What a signed-in account stores">
        <p>Kept in the EdenForge database, under your account ID:</p>
        <ul>
          <li>
            Your Cloud collection: the forms you own, the rarity, Stellar
            Awakening and Light or Shadow points you recorded.
          </li>
          <li>
            Your Cloud teams, including the names, purposes and notes you typed.
          </li>
          <li>
            The links you published, your Strategy Requests and the proposals
            you sent, with their text and video references.
          </li>
          <li>
            Short technical records that make saving reliable: records of recent
            commands, valid for up to about seven days so a retry is not applied
            twice and cleared after that when the feature is next used, and
            daily counters that enforce usage limits.
          </li>
        </ul>
        <p>
          Unfinished proposal drafts you make while signed in are kept in your
          browser and are removed from it when you sign out.
        </p>
      </PolicySection>

      <PolicySection id="sharing" title="What you make public">
        <p>
          Nothing is public until you publish it. A published link is unlisted,
          and the pages ask search engines not to index them, but{" "}
          <strong>anyone who has the link can open and forward it</strong>, and
          people may keep copies or screenshots after you take it down.
        </p>
        <ul>
          <li>
            <strong>Collection links</strong> show a fixed snapshot of your
            owned forms, plus the rarity, awakenings and points if you chose to
            include them. You pick 7 days, 30 days or no expiry, and you can
            revoke the link.
          </li>
          <li>
            <strong>Team links</strong> show that team&rsquo;s name, purpose,
            notes, characters and the equipment you set for them. A viewer can
            save their own copy, which is theirs and is not affected when you
            revoke the link.
          </li>
          <li>
            <strong>Strategy Requests</strong> show the title, description,
            constraints, videos and the part of your collection you chose to
            share, while the request is open. If you attach a team, its name,
            notes, characters and equipment are shown too. You can close,
            extend, replace the link of, or delete a request.
          </li>
          <li>
            <strong>Proposals</strong> you send are shown to the person who made
            the request and to you. They carry the alias you chose and a
            contributor label for that request, or a guest name if you sent it
            without an account.
          </li>
        </ul>
        <p>
          Shared pages do not show your name, email address or account ID. Text
          you write is shown as you wrote it, so do not put personal information
          in names, notes or descriptions.
        </p>
      </PolicySection>

      <PolicySection id="statistics" title="Visit statistics">
        <p>
          EdenForge counts visits to learn whether the site is useful and where
          people get stuck. It started doing so on 27 December 2026.
        </p>
        <ul>
          <li>
            <strong>What is counted:</strong> the page you open, the site you
            came from (only its name, such as facebook.com), a label in links
            the owner posts, and whether you use a phone, a tablet or a
            computer. Also that one of these things happened: the page was
            touched, clicked or scrolled or a key was pressed (never where on
            the page or which key), a collection was started, a team was
            created, its frontline was completed, a collection or team link was
            created, a shared team was copied, a request was published, a
            proposal was sent, or someone signed in.
          </li>
          <li>
            <strong>What is never included:</strong> your name, email or
            account, your characters, the names and notes you type, and the
            private part of a shared link.
          </li>
          <li>
            <strong>No cookies.</strong> The counts go through EdenForge&rsquo;s
            server to PostHog, a statistics service in the United States, with
            your IP address and browser description. PostHog turns those two
            into a code that changes every day and, according to its published
            code, removes them before it stores the counts. Someone who returns
            tomorrow is counted as a new visitor.
          </li>
          <li>PostHog keeps the counts for about one year.</li>
        </ul>
        <p>
          You can stop this for the browser you are using. The choice is saved
          in this browser only. Clearing this site&rsquo;s data removes it, and
          Safari can do that by itself after a week without a visit.
        </p>
        <UsageChoice />
      </PolicySection>

      <PolicySection id="youtube" title="YouTube videos">
        <p>
          A request or proposal can reference YouTube videos. EdenForge stores
          the video ID, an optional start time and an optional note. Nothing is
          loaded from YouTube until you press <strong>Play</strong>. When you
          do, your browser connects to YouTube and Google, which learn this
          site&rsquo;s address and handle that visit under their own policies.
        </p>
      </PolicySection>

      <PolicySection id="providers" title="Who processes the data">
        <ul>
          <li>
            <strong>Vercel</strong> hosts the site and the character artwork.
            Like any host it receives your IP address and request details, uses
            them to deliver pages and limit abuse, and keeps its own operational
            logs. It also runs the{" "}
            <a href="#guest-teams">check against automated senders</a>.
          </li>
          <li>
            <strong>Neon</strong> hosts the database and the sign-in service,
            and keeps its own operational records.
          </li>
          <li>
            <strong>Google</strong> signs you in, and provides YouTube when you
            press Play.
          </li>
          <li>
            <strong>PostHog</strong> receives the{" "}
            <a href="#statistics">visit statistics</a>, unless you turn them
            off.
          </li>
          <li>
            <strong>Reddit</strong>, only if you write to the owner there: your
            username and message are handled by Reddit.
          </li>
        </ul>
        <p>
          Each of them handles that information under its own policies and
          retention periods, which EdenForge does not control. EdenForge&rsquo;s
          own code uses your IP address only in memory, briefly, to limit how
          fast shared links can be opened, teams sent without an account and
          visits counted, and to pass a visit on to PostHog; it does not write
          it to its database or to the messages it logs. EdenForge has added no
          advertising tools.
        </p>
      </PolicySection>

      <PolicySection id="retention" title="How long data is kept">
        <ul>
          <li>
            Cloud data stays until you delete it or your account is deleted.
            There is no automatic clean-up of inactive accounts.
          </li>
          <li>
            Links and requests stop working when they expire or are revoked.
            Their records stay in your lists for a while; only a limited number
            of old ones is kept per account.
          </li>
          <li>
            The owner takes encrypted backups by hand and aims to keep each for
            about 30 days. The database provider also keeps a short recovery
            history. Deleted data can remain in both until they lapse.
          </li>
          <li>
            If the service ever has to be restored from a backup, changes made
            after that backup can be lost. The owner re-applies the deletions on
            record before reopening the service; a deletion made in between
            could need to be requested again.
          </li>
        </ul>
        <p>
          These are the current working practices of a one-person beta, not
          guarantees.
        </p>
      </PolicySection>

      <PolicySection id="choices" title="Deleting and getting your data">
        <ul>
          <li>
            You can delete Cloud teams, revoke links, close or delete requests
            and withdraw proposals yourself at any time. A team sent without an
            account is taken back from the browser that sent it, as{" "}
            <a href="#guest-teams">described above</a>.
          </li>
          <li>
            You can export your collection as a file, and back up teams saved in
            the browser. There is no export for Cloud teams, requests or
            proposals, and no established procedure for providing a copy of
            them; you can ask through <Link href="/contact">Contact</Link> and
            the owner will say what is possible.
          </li>
          <li>
            <strong>
              There is no &ldquo;delete my account&rdquo; button yet.
            </strong>{" "}
            To delete your account, ask through{" "}
            <Link href="/contact">Contact</Link>. Once the owner is satisfied
            the request comes from the account&rsquo;s holder, your Cloud data
            and your sign-in record are removed by hand. A one-way fingerprint
            of the account ID is kept so that an old session cannot bring the
            data back. This is a manual process without a fixed turnaround, and
            copies can remain in backups for a while, as described above.
          </li>
          <li>
            Copies other people saved, files you exported and guest snapshot
            links are outside EdenForge&rsquo;s control.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="changes" title="Changes and questions">
        <p>
          This notice will change as the beta does; the date at the top shows
          the latest version. For questions, see{" "}
          <Link href="/contact">Contact</Link>. What may be published is in the{" "}
          <Link href="/guidelines">Community guidelines</Link>.
        </p>
      </PolicySection>
    </PolicyPage>
  );
}
