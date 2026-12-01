# League data access from a hosted service (Sleeper, ESPN, Yahoo)

Researched 2026-11-30. Not legal advice. It builds on #2 (Yahoo terms), #4 (Sleeper and ESPN terms), #14 (ESPN's fate) and #18 (Yahoo approval and go-live), and doesn't repeat them. Pages were read through a summarizing fetch tool, so check the wording against the source before relying on it. **UNVERIFIED** marks what no primary source confirmed, and **INFERENCE** marks my reading rather than a stated fact.

The question: today each pundit runs Lazy Pundit on their own machine with their own credentials. What changes if one hosted service (a remote MCP server reached from the Claude or ChatGPT phone apps) fetches league data for many users and stores their lore and rankings?

## Summary

- **Sleeper** needs no credentials, so the hosted server holds none for it. The API docs allow free non-commercial use and say to stay under 1000 calls a minute or risk an IP block, and one server's calls for every user share that budget. Sleeper's Terms of Use (updated 2026-11-17) now ban third parties and automated access to the Services unless Sleeper consents, which sits awkwardly beside the API docs' open offer.
- **ESPN** has no official or sanctioned route: its public API was retired in 2014. A hosted server holding users' `espn_s2`/`SWID` cookies means each user shares their account session with a third party, which Disney's terms forbid ("you will not share your account or account information with others"), on top of the ban on automated access that #4 already found. A league manager can make a league viewable to the public, but ESPN describes that as some pages via a shared link, and no primary source confirms the API serves such a league without cookies.
- **Yahoo** works through one registered app with OAuth for each user, which is the shape a multi-user app needs. Yahoo's application form asks for expected users in tiers (under 1,000, up to 100,000, over 100,000), so it expects multi-user apps. But access is approved per use case, and the project's existing approval was for personal use. A hosted service would need a new application naming the multi-user use case, and a hosted design must be checked against the signed agreement (see section 3).
- **Any remote MCP server** must act as an OAuth 2.1 resource server, must validate that tokens were issued for it, and must not pass the client's token through to upstream APIs. A server that holds one Yahoo app and runs Yahoo's OAuth for its users is what the MCP spec calls an "MCP proxy server", and it must get per-client consent before forwarding to Yahoo's authorization server.

## 1. Sleeper

### Verified
- API docs (https://docs.sleeper.com/, no date on the page; read 2026-11-30):
  - It is "a read-only HTTP API that is free to use for non-commercial purposes", and "For commercial use of the Sleeper API, please reach out to us directly" to discuss licensing.
  - "We do not perform authentication as our API is read-only and only contains league information." So a hosted server stores no Sleeper credentials: a username or league ID is enough.
  - "A general rule is to stay under 1000 API calls per minute, otherwise, you risk being IP-blocked." The limit is stated against an IP, not a user or app, and a 429 means too many requests.
  - Attribution is required for trending data: "Please give attribution to Sleeper you are using our trending data."
  - The players endpoint: "You should save this information on your own servers", called no more than once a day. That is the docs inviting a server-side cache of the player map.
- Terms of Use (https://support.sleeper.com/en/articles/5486620-terms-of-use, "Last Updated: November 17, 2026"; #4 read an October 6, 2026 version that had no API language in its first ~100k characters):
  - §9.2: a licence "for your personal and non-commercial use, as the Services were intended to be used."
  - §11.1 lists, as needing Sleeper's express written consent: "Crawl or scrape the Services in any way, shape, or form, for any purpose whatsoever", "Access, query, extract, or receive any data or content from the Services through any automated means", and "Use our Services for any commercial or business purpose or for the benefit of any third-party".
  - §11.1 also bars users from sharing "your login credentials, access tokens, session identifiers" and from connecting their account to a third-party product for that third party's commercial purposes.
  - §11.3: "No third-party is authorized to access, use, scrape, crawl, query, or retrieve any data or content from the Services", including through a user's account, and "A user's provision of credentials, tokens, or authorization to a third-party does not constitute authorization."
  - §9.2 says connecting to an "Approved Integration Partner" is a permitted use, and §2.9 refers to third-party products with "a separate written agreement with Sleeper".

### Not found
- Whether the Terms' "Services" include `api.sleeper.app`. The Terms (as relayed) mention the API only as a navigation link, and the API docs don't point to the Terms. **UNVERIFIED.**
- Any Sleeper statement on hosted, multi-user, or non-commercial-but-public apps, or how an "Approved Integration Partner" is approved.

### Inference
- The API docs are the specific grant and a hosted service needs no user credentials, so Sleeper is the least affected platform. But the November 2026 Terms are broad enough that a hosted, non-commercial service serving the public should ask Sleeper before it grows, and anything paid needs a licence under the docs.
- The 1000-a-minute budget is per IP. Lazy Pundit's refresh makes a handful of calls per league, so one server could serve many leagues inside it, but bursts (everyone refreshing after Monday night) need a queue.

## 2. ESPN

### Verified
- There is no ESPN developer programme. ESPN stopped issuing public API keys in 2014 and deactivated them that December; this is from contemporary reporting, not an ESPN page (https://www.cmswire.com/cms/customer-experience/espn-slam-dunks-its-public-api-026291.php, **LOWER TRUST**). No ESPN-owned page offering fantasy API access was found.
- Disney Terms of Use (https://disneytermsofuse.com/english/, last updated 2024-05-24) cover ESPN by name: Disney Products "may be branded Disney, ABC, ESPN, …".
  - §1.F: "You agree that you will not share your account or account information with others", and "You are responsible for taking reasonable steps to maintain the confidentiality of your username and password."
  - §2.A: "personal, noncommercial use only". §2.B.x: no access, monitoring, copying or extracting "using a robot, spider, script, or other automated means", including "data mining or web scraping" (as #4 found).
- `espn_s2` and `SWID` are what the community wrapper needs for a private league: "For private leagues you will also need two more parameters; your swid and espn_s2." Its public-league example passes neither (https://github.com/cwendt94/espn-api/wiki, **community source**).
- ESPN Fan Support, "Making a Private League Viewable to the Public (LM Only)" (updated 2026-11-11, https://support.espn.com/hc/en-us/articles/360000064451): "This setting only enables specific pages to become viewable to the public and only via a shared link", it doesn't make the league joinable, and "This setting can be changed by the LM at any time during the season."
- `https://www.espn.com/robots.txt` (read 2026-11-30) disallows `anthropic-ai`, `ChatGPT-User` and `GPTBot` site-wide; the `*` group has no fantasy or API rule. `lm-api-reads.fantasy.espn.com/robots.txt` returns 403. robots.txt governs crawlers, and a server calling the API for users isn't one, but it shows ESPN's stance on AI agents.

### Not found
- Whether `lm-api-reads` serves a "viewable to the public" league's data without cookies, and whether that covers every view Lazy Pundit pulls (matchups, rosters, transactions). The wiki implies it; no ESPN page says so. **UNVERIFIED**, and testable with one public league.
- Whether ESPN blocks or challenges calls from cloud-provider IP ranges. **UNVERIFIED.**
- What `espn_s2` grants beyond fantasy reads. **INFERENCE:** it is a login session cookie, so a server holding it holds a session for the user's whole ESPN/Disney account, not a read-only fantasy grant.

### Inference
- Locally, the pundit hands their own cookie to their own machine (#14 chose that as the least risky shape). Hosted, the user hands it to someone else, which is the sharing §1.F forbids, and the operator then holds a pile of live Disney sessions. That is a different risk class from the local tool, for the users and for the operator.
- The only cookie-free path is a league the LM has made viewable to the public, and whether the API honours that is unverified.

## 3. Yahoo

### Verified
- Developer page (https://sports.yahoo.com/developer/, read 2026-11-30):
  - Access needs an application and agreement to the "API Access and Use Agreement". Applicants "provide information about your organization, your product, and use case(s)".
  - "Developers may create only a single account."
  - Attribution: "Fantasy data provided by Yahoo Fantasy", plus the official logo "whenever referencing or using Yahoo Fantasy Sports API information".
  - Throttling: "we may temporarily throttle or limit access" if usage "is excessive over the course of short periods of time or impacts performance". No numbers.
  - OAuth 2.0 authorizes access to league, team and player information.
- Access form (https://sports.yahoo.com/developer/access/, read 2026-11-30):
  - "Expected Users": "Small (< 1,000 users)", "Medium (1,000 – 100,000 users)", "Large (100,000+ users)".
  - "Applications must clearly identify the product being built, the Yahoo Fantasy Sports data required, and the intended user base, including where access is limited to personal or single league use."
  - Existing Yahoo Developer Network users enter their app's Client ID.
- API docs (https://sports.yahoo.com/developer/docs/): "A particular user can only retrieve data for private leagues of which they are a member, or for public leagues." Registering an app means asking for private user data and Read access to Fantasy Sports. So one app with each user's OAuth grant reads exactly that user's leagues, which is the multi-user shape.
- Yahoo Terms (https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html, references a 2026-01-02 version), which the API agreement incorporates (as #2 found): §2(i) licenses APIs as "personal, royalty-free, non-transferable, non-assignable, revocable, and non-exclusive"; §2(e) bars commercial reuse; §2(d)(x) bars using the Services "to create any database, archive, mobile application, data feed, widget or any other aggregated data source".
- #18 recorded the developer reports: approvals are per use case, one application was declined on 2026-10-19 because its use case didn't fit the agreement, and the terms cover only the US and Canada.

### The signed agreement
The maintainer signed Yahoo's API Access and Use Agreement in November 2026 (the copy is in the git-ignored `private/yahoo/`). **The agreement names itself as Confidential Information, so this public file doesn't quote or summarise those terms.** Read them in the private copy before designing anything hosted. What can be said from public sources: the project's approval was for a personal, single-league tool (#2, #18), and Yahoo approves a stated use case, not an app in general.

### Not found
- A public statement of what Yahoo requires for a multi-user approval (privacy policy, security review, fees, user caps). **UNVERIFIED.**
- Whether an approved personal-use app can be re-scoped, or whether a new application is needed. **UNVERIFIED**; Yahoo's form takes an existing Client ID, which suggests an existing app can be resubmitted.
- Numeric rate limits, per app or per user token.

### Inference
- Technically Yahoo is the best fit for hosting: one app, one OAuth grant per user, no shared credentials. The blocker is contractual: a hosted multi-user service is a different use case from the one approved, so it needs a new application, and the confidential terms decide what the server may store.

## 4. What a remote MCP server forces, whatever the platform

### Verified
- MCP Authorization spec, 2025-11-25 (https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization):
  - Authorization is optional, but an HTTP server that does it acts as an OAuth 2.1 resource server and "MUST implement OAuth 2.0 Protected Resource Metadata (RFC9728)".
  - Clients register by Client ID Metadata Documents (preferred), pre-registration or Dynamic Client Registration.
  - "MCP servers MUST validate that access tokens were issued specifically for them as the intended audience."
  - "If the MCP server makes requests to upstream APIs, it may act as an OAuth client to them. The access token used at the upstream API is a separate token, issued by the upstream authorization server. The MCP server MUST NOT pass through the token it received from the MCP client."
  - "Clients and servers MUST implement secure token storage", and "MCP proxy servers using static client IDs MUST obtain user consent for each dynamically registered client before forwarding to third-party authorization servers".
- MCP Security Best Practices, 2025-11-25 (https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices):
  - An "MCP Proxy Server" is one "acting as a single OAuth client to the third-party API", the Yahoo case. It "MUST" keep "a registry of approved `client_id` values per user", show its own consent page naming the client, the third-party scopes and the redirect URI, and validate a single-use `state`.
  - "MCP Servers MUST NOT use sessions for authentication", and session data should be keyed `<user_id>:<session_id>`.
- Claude custom connectors (https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp, "updated this week" on 2026-11-30): "the connection to your MCP server originates from Anthropic's servers, not from your machine's network interface", so the server must be public over HTTPS. Connectors support OAuth or fixed header credentials. Free plans get one custom connector. The page says connections behave the same across clients "including … the mobile apps"; whether a phone can *add* a connector, rather than use one added on the web, isn't stated. **UNVERIFIED.**
- ChatGPT Apps SDK auth (https://developers.openai.com/apps-sdk/build/auth): servers implement the MCP OAuth 2.1 flow, publish `code_challenge_methods_supported` with `S256`, and should prefer Client ID Metadata Documents; ChatGPT runs DCR "once per MCP server connection". Mobile support isn't stated on that page. **UNVERIFIED.**

### What the server must hold
From the above and the platforms' terms:
- **An identity per user** from its own OAuth server (or a hosted identity provider), since tokens must be issued for the MCP server.
- **Upstream credentials per user:** none for Sleeper; a Yahoo access and refresh token (Yahoo may rotate the refresh token, #2); for ESPN, the user's `espn_s2`/`SWID`, which the Disney terms bar them from sharing.
- **Per-user content:** lore, rankings and snapshots, which today live on the pundit's disk. Lore holds things leaguemates said about each other, so it is personal data about people who never signed up.
- **Obligations the terms attach:** Sleeper's trending-data attribution and once-a-day player-map caching; Yahoo's attribution on every display, plus the confidential agreement's terms; nothing published by ESPN, since there's no programme.

### Not found
- Data deletion or retention rules in Sleeper's API docs or Terms beyond account closure (§18). Sleeper's Privacy Notice wasn't read.
- Privacy-law duties (CCPA, GDPR) for a non-commercial hobby service holding third parties' personal data. Not researched here.

## Implications for Lazy Pundit

This section is my reading, not cited fact.

**A phone pilot could start with Sleeper.** It needs no user credentials, the API docs allow non-commercial use, and one server's traffic fits the per-IP budget with a queue. Before inviting anyone outside the testers, email Sleeper about a free hosted service, because the November 2026 Terms ban third-party and automated access without consent and the API docs and Terms don't say which wins. Show the Sleeper credit the outputs already carry (#14).

**Yahoo is blocked until Yahoo approves a hosted use case.** The plumbing fits (one app, OAuth per user, the MCP proxy pattern), but the current approval covers a personal tool. Read the confidential agreement in the private copy first, since it may shape the design more than the OAuth work does. Then apply again with the expected-users tier and the hosted use case stated.

**ESPN is blocked for a hosted service.** Collecting users' session cookies is the account sharing Disney's terms forbid, and it makes the server a store of live Disney sessions. The adapter should stay local-only (#14's reasoning gets stronger, not weaker, under hosting). A narrow exception worth one test: leagues whose LM has made them viewable to the public, if the API serves them without cookies.

**Hosting itself**, whatever the platforms: an OAuth 2.1 authorization server (or a hosted identity provider), audience-checked tokens, encrypted upstream token storage, per-client consent for the Yahoo proxy flow, and a deletion path for a user's lore, rankings and tokens. Lore about leaguemates is the most sensitive data the server would hold.

**Open questions**
1. Does Sleeper consider `api.sleeper.app` part of the "Services" in its Terms §11, and will it bless a free hosted service in writing?
2. What does the signed agreement allow a hosted Lazy Pundit to do? (Maintainer, private copy.)
3. Would Yahoo approve a multi-user hosted use case for a non-commercial project, and does that need a new app or a resubmitted Client ID?
4. Does `lm-api-reads` serve a public-viewable ESPN league without cookies, for every view Lazy Pundit pulls?
5. Can the Claude and ChatGPT phone apps add a custom connector, or only use one added on the web?
6. What privacy duties come with holding lore about leaguemates who never signed up?
