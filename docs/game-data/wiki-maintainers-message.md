# Draft message to the Another Eden Wiki maintainers

For the owner to send through the wiki's own channel (every page points to the `#wiki` channel on their Discord). Not sent by anyone else. Adjust the wording to your own voice before sending.

---

Hi! I maintain EdenForge (https://edenforge.vercel.app), a free, unofficial Another Eden companion: a collection tracker and team builder. It has no ads and nothing for sale.

Players pointed out factual errors in my character data, especially Stellar Awakening eligibility, and they were right. I'm fixing that, and your wiki is the most complete English reference I've found.

While checking, I noticed the wiki exposes Cargo tables through the MediaWiki API (Characters, Sidekicks and so on). Before I rely on it I'd like to ask how you'd prefer this to be done:

1. Is it OK to run a small number of Cargo queries occasionally (a few requests after each game update) to compare my catalog against yours? Is there a frequency or method you'd rather I use, or an export you already provide?
2. I'd store normalized facts only (which forms exist, rarity range, element, weapon, whether a form has Stellar Awakening), each checked by a person before it ships. No page text and no images. Does that fit your CC BY-SA licence as you understand it, and how would you like to be credited?
3. Is there anything you'd rather I not use?

I also saw that your robots.txt asks AI assistants acting for a user (Claude-User and others) to stay out. While checking my data I used one in my own browser, for a few pages and about twenty small Cargo queries, before I had read that part of the file. I've stopped that, and I took the comparison file I had published back out of my repository; it is still in the history, so I've added your attribution and licence to it. Until I hear from you, I'll read the wiki myself. If you're fine with an assistant reading a few pages for fact-checking, or would rather it never did, please tell me.

To be upfront: I build EdenForge with AI coding assistants. The wiki's content would not be used to train any model. The only use is checking and correcting game facts, and the catalog is reviewed by hand. If your policy on automated or AI-assisted access rules this out, tell me and I'll keep doing the comparison manually.

I'm also happy to report back any discrepancies I find on your side.

Thanks for the work you put into the wiki.

---

Notes for the owner:

- The wiki's `robots.txt` sets `ai-train=no` and `use=reference`. The message addresses that directly on purpose.
- Do not start any recurring query before they answer.
- If they say no, the manual comparison used in this audit (reading the rendered Characters table) remains available.
