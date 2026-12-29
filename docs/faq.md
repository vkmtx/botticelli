<p align="center"><img src="assets/brand/mark-transparent.png" width="72" alt="botticelli"></p>

# FAQ

> **Status:** built (M3b, #4). Covers what is built up to M3b. This page collects the questions from every guide in one place. Each answer links to the page that has the detail. The per-page FAQs stay where they are.

## In one minute

Find your question under Install, Using, Library, Pinterest and terms, or Privacy. For an error message, use [Troubleshooting](./troubleshooting.md) instead.

## Install

**What do I need?** Node 22.19 or newer. Nothing else: no compiler and no native modules ([Install](./install.md#requirements)).

**Is there an npm package or `npx botticelli`?** Not yet. Install the release tarball from GitHub, or build a clone ([Install](./install.md#install-the-server)).

**`npm ci` fails with an engine error.** Your Node is older than 22.19.0. Check `node --version` ([Getting started](./getting-started.md#troubleshooting--faq)).

**The agent does not list botticelli.** Restart the agent, and check that `botticelli` runs in a terminal ([Troubleshooting](./troubleshooting.md#the-agent-does-not-list-botticelli)).

**Where does the server look for `botticelli.config.json` and `refs/`?** In the folder it starts in. It does not search parent folders ([Install](./install.md#where-the-server-starts-matters), [Configuration](./configuration.md#troubleshooting--faq)).

**I changed `botticelli.config.json` and nothing happened.** The server reads it once, at start. Restart the server ([Configuration](./configuration.md#troubleshooting--faq)).

**How do I uninstall it?** `npm uninstall -g botticelli`, then remove the entry from your client's settings. Your Library is not touched ([Install](./install.md#uninstall)).

**Why do I need a proxy, and how do I set one?** Only if Pinterest is blocked on your network. Set `BOTTICELLI_PROXY` (or `HTTPS_PROXY`). `BOTTICELLI_PROXY` wins ([Configuration](./configuration.md#environment-variables-built)).

## Using

**What does a typical session look like?** `search` with a Sheet, `look` at the numbers you like, `save` them to a Board, then `moodboard` ([Getting started](./getting-started.md), [Recipes](./recipes.md)).

**Do I have to name the tools in my prompt?** No. Describe the job and the agent picks the tools.

**Why does `search` return fewer Refs than my `limit`?** The Source reads up to 12 pages to fill `limit`, but very strict filters can still leave fewer, and Pinterest ends some feeds early. Pass `next` as `cursor` for more ([Tools](./tools.md#search)).

**Why can I not call `related` on a search result?** Only when logged out: Pinterest then gives search results no pin id, so there is nothing to look up. Paste a pin link, or set up the optional [login](./login.md), which gives search results real ids. ([Troubleshooting](./troubleshooting.md#a-ref-from-search-does-not-work-in-related)).

**What is the difference between `#3` and `p:3f9a`?** `#3` is a position in the last result and changes with every new search. `p:3f9a` is stable for the whole session. Neither survives a new session ([Tools](./tools.md#handles)).

**Can I search by colour?** Not directly. The agent can compare the palettes it gets from `search` and `palette` ([Recipes](./recipes.md#match-a-brand-palette)).

**What happens when a source cannot do something?** The tool answers with a clear error that names the Source and the Capability ([Tools](./tools.md#troubleshooting--faq)).

**What does `crop` do in `visual_search`?** It limits the search to a region of the pin's image. `{ "x": 0, "y": 0, "w": 1, "h": 0.5 }` is the top half. Leave it out for the whole image. `visual_search` needs a [login](./login.md) ([Tools](./tools.md#visual_search)).

**What does Pinterest being logged out limit?** One-hop `related` from a pin you paste, public boards, pin details and search all work. Visual search and chaining `related` from search results need the optional [login](./login.md). Private boards with a login were not tested ([Sources](./sources.md#capabilities)).

## Library

**Where do my saved images go?** To `refs/<board>/` in the folder the server started in, or the folder in `BOTTICELLI_LIBRARY` or `library` of the config file ([Library and moodboards](./library-and-moodboards.md#layout-on-disk)).

**What is a Sidecar?** The `.json` file next to each saved image. It records where the image came from, its palette and its dhash ([Library and moodboards](./library-and-moodboards.md#sidecar-fields)).

**What is the difference between a Collection and a Board?** A Collection is a group inside a Source, such as a Pinterest board. A Board is a folder of saved Refs in your Library ([Glossary](./glossary.md)).

**A file has a `-2` suffix.** The first name was taken. Nothing is ever overwritten ([Library and moodboards](./library-and-moodboards.md#troubleshooting--faq)).

**Can I put the Library in git?** Yes. Keep the Sidecars with the images, because they hold the credit.

**Can I move or rename a Board folder?** Do not. `index.json` lists it by name ([Library and moodboards](./library-and-moodboards.md#troubleshooting--faq)).

**Does `save` overwrite or leave half-saved files?** No. It never overwrites, never writes outside the Library and rolls back a failed save ([Library and moodboards](./library-and-moodboards.md#path-confinement-and-safety)).

**Where is my cache, and is it safe to delete?** `~/.cache/botticelli`, or `BOTTICELLI_CACHE_DIR`. Yes, it is safe. It holds at most 200 MB ([Configuration](./configuration.md#troubleshooting--faq)).

**Can I share the Moodboard page?** Yes. It is plain HTML that links the images by file name. Share the whole Board folder. Credit the creators ([Library and moodboards](./library-and-moodboards.md#moodboards)).

## Pinterest and terms

**Is botticelli affiliated with Pinterest?** No. It is an independent open-source project ([Privacy and terms](./privacy-and-terms.md)).

**Does it use the official Pinterest API?** No. The official API has no keyword search for third-party apps, so botticelli reads the same web resources the Pinterest site reads. That is against the spirit of Pinterest's terms. You use it at your own risk ([Privacy and terms](./privacy-and-terms.md#terms-of-service)).

**Will Pinterest ban me?** Anonymous use did not trigger a block in testing. That is not a guarantee. A logged-in session can restrict the account, which is why login is opt-in and needs a secondary account ([Login](./login.md)).

**Do I need to log in?** No ([Login](./login.md#troubleshooting--faq)).

**Can I use the images in my product?** Not as they are. They are references. Ask the creator ([Privacy and terms](./privacy-and-terms.md#troubleshooting--faq)).

**Pinterest changed and nothing works.** See [Troubleshooting](./troubleshooting.md#pinterest-changed-something).

## Privacy

**Does botticelli send my queries anywhere besides Pinterest?** No. A search goes only to Pinterest (`www.pinterest.com`, `pin.it` and `*.pinimg.com`). Are.na is contacted when you open one of its channels, blocks or images, and by `health`, and gets only that address ([Privacy and terms](./privacy-and-terms.md#what-is-sent-where)).

**Is there telemetry?** None ([Privacy and terms](./privacy-and-terms.md#telemetry)).

**Does it store my Pinterest password?** No. It never asks for one.

**What does it store, and where?** Your Library, the optional config file, learned endpoints in `~/.config/botticelli/endpoints.json` and the cache. Nothing else ([Privacy and terms](./privacy-and-terms.md#what-is-stored-and-where)).

**Does the Moodboard call another service?** Your browser asks Google Fonts for two fonts when you open the page. The server does not. Offline, the page falls back to Georgia.

**Does the agent see my images?** The Sheet is sent to your agent as an image, so your AI provider sees it, as with any image you give an agent. Saved files stay on your disk.
