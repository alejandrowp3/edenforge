import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage, PolicySection } from "../../../features/policy/page";

export const metadata: Metadata = {
  title: "How EdenForge is built · EdenForge",
  description:
    "Who makes EdenForge, what AI tools did and did not do, and how each change is checked before release.",
};

export default function HowItWasBuiltPage() {
  return (
    <PolicyPage
      title="How EdenForge is built"
      lead="EdenForge is a free fan project made by one person with the help of AI tools. This page says what the tools did, what they did not do, and how the work is checked, so you can decide how much to trust it."
    >
      <PolicySection id="who" title="Who makes it">
        <p>
          One person owns the project. They decide what it does, review every
          change, test it and publish it. It is not a company, it has no ads and
          it earns nothing. You can write to them on the{" "}
          <Link href="/contact">Contact page</Link>.
        </p>
      </PolicySection>

      <PolicySection id="ai-did" title="What the AI tools did">
        <ul>
          <li>
            <strong>Code.</strong> Most of the code was written by Claude Code,
            an AI coding assistant, following the owner&rsquo;s instructions.
            ChatGPT and Codex were used to plan and to review changes.
          </li>
          <li>
            <strong>Interface design.</strong> The look of the site, including
            the logo and icons, was designed with an AI design tool (Claude
            Design) and then adjusted in code. These are vector graphics, not
            generated pictures.
          </li>
          <li>
            <strong>Wording.</strong> The English text on the site was written
            with AI help and read by the owner, whose first language is not
            English. If a sentence reads strangely or is wrong,{" "}
            <Link href="/contact">tell us</Link>.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="ai-did-not" title="What the AI tools did not do">
        <ul>
          <li>
            <strong>Game data.</strong> Characters, styles, elements, weapons
            and equipment are not made up by an AI. They come from the sources
            listed on the <Link href="/credits">Credits page</Link>, and what an
            AI tool says is not treated as a source of game facts.
          </li>
          <li>
            <strong>Character artwork.</strong> Every character portrait is game
            artwork, not generated. The only other pictures are the logo,
            interface icons and a geometric emblem that stands in when a
            portrait is missing, all drawn as vector graphics. The{" "}
            <Link href="/credits#artwork">Credits page</Link> says where the
            portraits come from and that permission to redistribute them has not
            been obtained.
          </li>
          <li>
            <strong>Decisions and releases.</strong> The tools do not publish
            anything. The owner decides what ships and ships it.
          </li>
        </ul>
      </PolicySection>

      <PolicySection id="checks" title="How changes are checked">
        <ul>
          <li>
            Every change goes through a pull request with automated checks: type
            checking, linting, unit tests, database tests on a throwaway
            database, and a production build.
          </li>
          <li>
            The owner looks at the result in a browser, on a desktop and a phone
            size and in the light and dark themes, before it is released.
          </li>
          <li>
            After each release a script checks the deployed site: the security
            policy is enforced, and the account and collection services refuse
            requests from someone who is signed out.
          </li>
        </ul>
        <p>
          None of this makes the software free of mistakes. AI-written code can
          have bugs like any other code. Chrome is the most tested browser;
          Firefox and Safari get less testing.
        </p>
      </PolicySection>

      <PolicySection id="incomplete" title="What is still incomplete">
        <p>
          The catalog is partial and not fully verified, and the Credits page
          lists what has been checked and what has not. The equipment data is
          incomplete. Check the game before spending resources on a character.
        </p>
      </PolicySection>

      <PolicySection id="data" title="Your data">
        <p>
          EdenForge has no ads. It counts visits without cookies, and you can
          turn that off. You can use the Collection and the Team Builder without
          an account. If you sign in, EdenForge keeps an account ID, not your
          name or email. The details are on the{" "}
          <Link href="/privacy">Privacy page</Link>.
        </p>
      </PolicySection>
    </PolicyPage>
  );
}
