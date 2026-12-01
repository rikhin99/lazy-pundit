# Phone assistant integrations: Claude and ChatGPT apps, MCP

Researched 2026-11-30 from primary sources only: Anthropic's help center (support.claude.com) and developer docs (claude.com/docs), OpenAI's help center (help.openai.com) and developer docs (developers.openai.com), the MCP specification, and GitHub repos. Most help-center pages give only a relative date ("Updated this week"), so each one is read as of 2026-11-30. Both vendors are changing these products quickly: OpenAI moved from "apps" to "plugins" in 2026, and custom GPTs retire on 2026-12-11. Re-check before building.

Items marked **NOT FOUND** were looked for and no primary source states them. Items marked **INFERENCE** are my reading, not a stated fact. Everything in "Implications for Lazy Pundit" at the end is inference.

The question: can a non-technical friend, on their phone, in the Claude or ChatGPT app, have the assistant pull their league, draft blurbs from the league's lore, let them reorder, publish, and hand back an image to paste into a group chat? What would Lazy Pundit have to build for that?

## Summary

- On both platforms the integration point is a **remote MCP server over HTTPS**. Neither phone app runs a local (stdio) MCP server. Claude's chat ignores local servers on every surface, and ChatGPT reaches a local server only through its Secure MCP Tunnel.
- **Claude:** any user, Free included (Free gets one), can add a custom connector by URL with no Anthropic review. A prefilled "add connector" link exists. Adding one from the phone is in beta, but a connector added on the web shows up in the iOS and Android apps. Interactive UI (MCP Apps) renders on iOS and Android.
- **ChatGPT:** adding a custom MCP server is web only. The help center gives full MCP to Business and Enterprise/Edu, and read/fetch-only to Pro. It doesn't mention Plus, Free or Go. For an ordinary friend's personal account, the practical route is a **plugin published to OpenAI's public directory**, which means review, a privacy policy and terms of service, a demo account, a video, and "must function reliably … on both desktop and mobile".
- **Custom GPTs are a dead end.** Personal accounts can no longer create them, and OpenAI retires them on 2026-12-11.
- **Images:** both hosts render interactive UI in a sandboxed iframe or WebView. Claude's MCP Apps can save a file (a PNG, say) to the user's device through `app.downloadFile` after the user confirms, where the host offers it. Claude's tool-to-chat file transfers (beta) work only for directory-listed connectors, not custom ones. ChatGPT's widget API has file upload and download-URL helpers. Neither vendor documents how an image in a plain tool result can be saved from the phone.
- **Drag to reorder:** possible in a fullscreen view. On Claude mobile, vertical drags inside an *inline* view go to the chat's scroll, so a vertical reorder list has to open fullscreen.
- **State:** both vendors tell app builders to keep durable data on their own server. Widget or view state is per-render and not storage. Project knowledge files exist on both platforms, but no source says a connector can read or write them.
- **Auth:** both follow the MCP authorization spec: OAuth 2.1, protected resource metadata, PKCE S256, and CIMD (preferred) or DCR for client registration. Both also accept no authentication. Neither supports `client_credentials`. Claude's API-key-in-header mode is a beta limited to some organizations. OpenAI's public submission rejects nonempty server headers.

## 1. Mechanisms, and which work on the phone

### Claude (claude.ai web, Desktop, iOS, Android)

| Mechanism | What it is | Phone |
| - | - | - |
| Custom connector (remote MCP by URL) | User enters an MCP server URL and Claude connects from Anthropic's cloud | Usable on iOS/Android once added. Adding on mobile is beta. |
| Directory connector | Reviewed listing in Anthropic's Connectors Directory | Browse and connect on iOS/Android |
| Interactive connector (MCP App) | Connector that renders UI in the chat | iOS/Android yes. Side panel and full-site views not on mobile yet. |
| Plugin | Bundle of skills plus connector references | Added on web or desktop. Works in chat on mobile once added. |
| Skill | Reusable instructions (`SKILL.md`), needs code execution on | Loads in "Chat", which the docs define to include the mobile apps |
| Project | Workspace with knowledge files and instructions | NOT FOUND: the Projects article says nothing about mobile |
| Artifact | Something Claude makes (doc, dashboard, small interactive tool) | Create, view and edit on iOS/Android. Sharing settings only on web or desktop. |
| Local MCP / desktop extension (`.mcpb`) | Server the desktop app starts | Desktop only. Ignored in chat. |

Sources:
- Remote connections come from Anthropic's cloud on every client, "the mobile apps" included: https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp
- "Web connectors are available for all users on Claude, Cowork, Claude Desktop, and Claude Mobile (iOS and Android)". "Installing connectors on mobile is currently in beta". A connected service "will be available to use the next time you log in to your account on Claude for iOS or Android": https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities
- "Claude connects to your server from claude.ai, Claude Desktop, Claude mobile, Cowork, and Claude Code, and the same connector infrastructure backs all of them": https://claude.com/docs/connectors/building
- Interactive connectors are "available for all users on Claude, Cowork, Claude Desktop, and Claude for iOS/Android". The side panel, full-site views and pinning "aren't available on Claude Mobile yet": https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude
- Plugin component support. "Chat" covers web, desktop and the mobile apps. Skills load. A remote MCP server with a fixed URL "works once you add or connect it". A local MCP server, `.mcpb` bundles included, is "Ignored": https://claude.com/docs/plugins/platform-support
- Plugins are on paid plans only ("Pro, Max, Ultra, Team, Enterprise"). The article names web, Desktop's Chat tab and Cowork as where you add and use them. Updated 2026-10-30: https://support.claude.com/en/articles/13837440-use-plugins-in-claude
- Skills: "available for users on Free, Pro, Max, Ultra, Team, and Enterprise plans". "This feature requires code execution to be enabled": https://support.claude.com/en/articles/12512180-use-skills-in-claude
- Projects: on all plans, and "Free users can create a maximum of five projects". You can add knowledge files and set instructions: https://support.claude.com/en/articles/9517075-what-are-projects
- Artifacts: available on every plan. On iOS and Android you can "Ask for a design, deck, or doc in any chat, view the result in the Artifacts tab, and edit the artifact". To change sharing, "use Claude on the web or Claude Desktop". An artifact reading connected apps works on paid plans on web and desktop only: https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them
- Local vs remote. "A remote server runs on infrastructure you host … Claude connects to it from every Claude app". A local server is packaged as a desktop extension: https://claude.com/docs/connectors/building and https://claude.com/docs/connectors/custom/add-unlisted

**Local stdio MCP on the phone: no.** Claude's chat ignores local MCP servers on every surface (platform-support page above).

### ChatGPT (web, desktop, iOS, Android)

| Mechanism | What it is | Phone |
| - | - | - |
| Plugin (replaced "apps" in 2026) | Bundle of an app (MCP server, optional UI) and/or skills, found in the Plugin directory | Plugins sidebar is on mobile, but "some tools … may be available only on desktop, web, or mobile" |
| Custom MCP server (old name "developer mode") | User adds an MCP server URL as a private plugin | **Web only** |
| Plugin hosted on ChatGPT Sites | Site that runs an MCP server, published as a plugin | Personal accounts can't share it with other users |
| Skills | Reusable workflows | Business, Enterprise, Healthcare, Edu only |
| Custom GPT with Actions | GPT that calls an OpenAPI-described API | Usable on mobile, but creation has ended for personal accounts. Retiring 2026-12-11. |
| Project | Workspace with files, instructions, project memory | Create and use on iOS/Android |

Sources:
- The app directory became the Plugin directory, and plugins are found in the sidebar "on ChatGPT web, desktop, or mobile". "Some tools, interactive views, or apps may be available only on desktop, web, or mobile": https://help.openai.com/en/articles/20001256-plugins-in-chatgpt (the 2026-07-09 migration date comes from search snippets of the help center and release notes, https://help.openai.com/en/articles/6825453-chatgpt-release-notes. I did not read it on a fetched page.)
- "Can I connect custom MCP servers on mobile?" "No - web only." Local servers are "Not directly". Use Secure MCP Tunnel. "You don't need to turn on Developer Mode first": https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors
- Steps to add a custom MCP server (Plugins, then +, then **Add custom MCP server**, URL or tunnel, auth, risk warning, **Create as a plugin**): https://developers.openai.com/apps-sdk/deploy/connect-chatgpt and https://developers.openai.com/api/docs/guides/developer-mode
- Sites-hosted plugin: "Pro and personal-account users can't currently share their Site-hosted plugin directly with other ChatGPT users": https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites
- Skills: "available to eligible ChatGPT Business, Enterprise, Healthcare, and Edu users": https://help.openai.com/en/articles/20001066-skills-in-chatgpt
- Custom GPTs: OpenAI plans to "retire custom GPTs and help creators move their workflows to plugins", with standard retirement on 2026-12-11. On mobile you open a GPT from the GPTs menu: https://help.openai.com/en/articles/8554407-gpts-in-chatgpt. Personal accounts (Free, Go, Plus, Pro) can't create or publish new GPTs. The mobile apps can use GPTs but not create them: https://help.openai.com/en/articles/8554397-creating-a-gpt
- Projects: create with + on mobile. Files per project: Free 5, Go/Plus 25, Pro/Business/Enterprise/Edu 40. "Apps in projects are available on ChatGPT Free, Go, Plus, Pro, Business, Teachers, Enterprise, and Edu plans": https://help.openai.com/en/articles/10169521-projects-in-chatgpt
- Background: Apps in ChatGPT launched 2025-10-06 for Free, Go, Plus and Pro outside the EEA, Switzerland and the UK, built on MCP: https://openai.com/index/introducing-apps-in-chatgpt/

**Local stdio MCP on the phone: no.** ChatGPT connects to public HTTPS endpoints or a Secure MCP Tunnel (help article 12584461 above).

## 2. Plans, and whether an ordinary user can add a third-party integration

### Claude

- Custom connectors work on "Free, Pro, Max, Ultra, Team, and Enterprise plans". "Free users are limited to one custom connector." On Team and Enterprise, an Owner adds the connector, then members click Connect: https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities and https://claude.com/docs/connectors/custom/add-unlisted
- Steps on Free, Pro, Max or Ultra: Connectors directory, then **Add**, then **Add custom connector**. Enter a name and URL and click **Continue**. Keep the **Detected** auth settings and click **Add**, then **Connect** and sign in. In a chat, turn it on from the **+** menu under Connectors: https://claude.com/docs/connectors/custom/add-unlisted
- A custom connector can be shared as an install link that opens the Add dialog prefilled: `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=NAME&connectorUrl=ENCODED_URL`. The user still reviews and confirms: https://claude.com/docs/connectors/building/directory-vs-custom
- The server must be reachable over the public internet on port 443, and traffic comes from `160.79.104.0/21`: https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp and https://claude.com/docs/connectors/building/authentication
- To change a custom connector's auth or URL, the user removes it and adds it again: https://claude.com/docs/connectors/custom/add-unlisted

### ChatGPT

- Custom MCP connections: "Custom MCP server connections and full MCP support are available for ChatGPT Business and Enterprise/Edu customers". "Pro users can connect custom MCP servers with read/fetch permissions." Plus, Free and Go are not mentioned. On Business, only admins and owners can create and publish: https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors
- OpenAI's developer-mode guide says only "Use ChatGPT on the web" and names no plans: https://developers.openai.com/api/docs/guides/developer-mode. Search snippets suggested other plan lists, but no fetched primary page confirmed them. Treat Plus access to custom MCP as **NOT FOUND**.
- Installing a published plugin: "Open Settings > Plugins, and select the app or the plugin that includes it", then Install, Connect, sign in, approve. Availability "depends on the app, your ChatGPT plan, region": https://help.openai.com/en/articles/11487775
- The plugin directory "is available across ChatGPT plans". Installing a given plugin "depends on your plan, workspace, role, region, and its included capabilities": https://help.openai.com/en/articles/20001256-plugins-in-chatgpt

## 3. Auth

### MCP spec (revision 2026-07-28)

https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
- "Authorization is **OPTIONAL** for MCP implementations." HTTP transports "**SHOULD** conform". STDIO "**SHOULD NOT**" and reads credentials from the environment.
- Authorization servers "**MUST** implement OAuth 2.1". MCP servers "**MUST** implement OAuth 2.0 Protected Resource Metadata (RFC9728)".
- Client registration uses CIMD (**SHOULD**), pre-registration, or DCR (**MAY**). "Dynamic Client Registration is deprecated and retained for backwards compatibility".
- Clients **MUST** send the RFC 8707 `resource` parameter. Tokens go in the `Authorization: Bearer` header and "**MUST NOT** be included in the URI query string". Servers "**MUST NOT** accept or transit any other tokens" (no passthrough of upstream tokens).

### Claude

https://claude.com/docs/connectors/building/authentication
- Supported types: `oauth_dcr` and `oauth_cimd` by default, and `oauth_anthropic_creds` (client entered in the developer portal, directory listings). `custom_connection` is by request. `static_headers` (API key or bearer token entered by an organization Owner) is "Beta, for a limited set of organizations". `none` is supported by default.
- Claude follows the 2025-03-26, 2025-06-18 and 2025-11-25 authorization specs. Its redirect URI for web, Desktop, mobile and Cowork is `https://claude.ai/api/mcp/auth_callback`. PKCE S256 on every request. A `401` with `WWW-Authenticate: Bearer resource_metadata=…` is required to start sign-in. Discovery and token endpoints get 10 s. `client_credentials` "isn't supported".
- A static credential is "the organization's credential, not a person's … If your tools need to act as the individual user, use OAuth instead."
- "Lazy authentication" lets tools that don't need an account work before sign-in: https://claude.com/docs/connectors/building/lazy-authentication (linked from the auth page; not fetched separately)
- In the custom-connector dialog, **No sign-in** plus an API key under **Request headers** is offered, but request headers are "in beta and available to a limited set of organizations": https://claude.com/docs/connectors/custom/add-unlisted

### ChatGPT

https://developers.openai.com/apps-sdk/build/auth
- OAuth 2.1 per the MCP authorization spec. PKCE `S256` must appear in `code_challenge_methods_supported`. Echo `resource`. Return `iss` (RFC 9207).
- "Use Client ID Metadata Documents (CIMD) as the preferred client registration method". DCR is supported, and "ChatGPT runs DCR once per MCP server connection".
- No machine-to-machine grants. A tool's `securitySchemes` can be `noauth`, `oauth2` or both. "Many plugin MCP servers can operate in a read-only, anonymous mode."
- A profile tool returns a stable opaque user `id` marked `_meta["openai/profile"]: true`.
- Public submission "does not support API-key or bearer-token connections", and "public submission rejects nonempty server headers": https://developers.openai.com/apps-sdk/deploy/submission

### Per-user secrets

- Neither platform documents a way for an end user to type a per-user secret (an ESPN cookie, a Yahoo token, an LLM API key) into the connector. Claude's request headers are organization-level and beta. OpenAI rejects server headers in public submissions. **INFERENCE:** a per-user secret has to be collected by the integration's own OAuth sign-in page or later by the server, tied to the OAuth identity, and stored server-side.
- No source says Lazy Pundit's own LLM key is needed in this setup. **INFERENCE:** the host assistant (Claude or ChatGPT) writes the blurbs itself from tool results, so the server need not call an LLM.

## 4. Output: images, files, interactive UI

### Claude

- Tool results can be "Text and image-based". Resources can be text or binary. Max tool result is about 150,000 characters, and a tool call times out at 240 s: https://claude.com/docs/connectors/building
- What a phone user can *do* with an image in a plain tool result (save, copy, share) is **NOT FOUND**.
- **File transfers** (a tool returns a file that Claude keeps in the chat, where the user can "open or download them") are beta. They work "in Claude on the web, Claude Desktop, Claude for iOS, Claude for Android", but "Custom connectors and MCP servers you add yourself don't work with file transfers." They roll out to Pro, Max and Ultra first, with Free to follow: https://support.claude.com/en/articles/18534325-send-files-to-connected-apps-and-save-files-from-them
- Developer side: transfers apply only to connectors "that people add from the Connectors Directory". The server must serve MCP revision 2026-07-28 and use Anthropic-approved storage hosts: https://claude.com/docs/connectors/building/files
- **MCP App download:** a view calls `app.downloadFile` with base64 `blob` contents (a PNG, for example). The user confirms in a **Download file** dialog. "Claude doesn't offer downloads everywhere that your view can appear", so check `app.getHostCapabilities()?.downloadFile` and otherwise "offer the content another way". `<a download>`, `blob:` and `data:` links don't work in the sandbox: https://claude.com/docs/connectors/building/mcp-apps/download-files. Which surfaces offer it (iOS? Android?) is **NOT FOUND**. Nothing listed restricts it to directory connectors (the directory-vs-custom table doesn't name it).
- **MCP Apps on mobile:** rendered "in a native WebView, `WKWebView` on iOS and `WebView` on Android". Display modes are `inline` and `fullscreen`. Inline cards: "No drill-ins", at most two actions. "On mobile touch devices, the conversation view owns vertical scrolling. When your app is rendered inline, vertical pan gestures that start inside it go to the conversation scroll". "If your app needs its own vertically scrollable viewport, request fullscreen". "When your app loads again, it starts from your HTML, so store on your server anything that you need to keep": https://claude.com/docs/connectors/building/mcp-apps/design-guidelines
- Custom vs directory for MCP Apps: on a custom connector, views may "lose some device features", and Claude can mark the views **Unverified**. Entry points and embedded sites need a Verified listing: https://claude.com/docs/connectors/building/directory-vs-custom and https://claude.com/docs/connectors/building/mcp-apps/getting-started
- MCP Apps spec: stable version 2026-01-26. Hosts listed include ChatGPT, Claude, VS Code and Goose: https://github.com/modelcontextprotocol/ext-apps

### ChatGPT

- UI runs "inside an iframe in ChatGPT" over the MCP Apps bridge, with `ui://` resources and MIME `text/html;profile=mcp-app`. Display modes are inline, fullscreen and picture-in-picture. `window.openai.setWidgetState` "is scoped to one rendered instance … Do not use it as the source of truth": https://developers.openai.com/apps-sdk/build/chatgpt-ui
- File helpers: `uploadFile`, `selectFiles`, and `getFileDownloadUrl({ fileId })`, which "returns a temporary download URL" for uploaded, selected, parameter or tool-referenced files. `openExternal` opens a vetted link in the browser. "On mobile, picture-in-picture may be presented as fullscreen": https://developers.openai.com/plugins/reference
- Whether a plain MCP image content block in a tool result shows in the ChatGPT chat, and whether a phone user can save it, is **NOT FOUND**.
- Guidelines: "Plugins must function reliably in ChatGPT on both desktop and mobile, including any UI components": https://developers.openai.com/apps-sdk/app-submission-guidelines

## 5. State between chats

- Claude MCP Apps: "store on your server anything that you need to keep" (design guidelines above).
- ChatGPT: "Store preferences and data that must survive across conversations, devices, or sessions in storage you control". "Authenticate the user so the MCP server can map each request to the correct account". "Avoid `localStorage` for core state": https://developers.openai.com/apps-sdk/build/state-management
- Project knowledge as a lore store. Claude Projects hold knowledge files and instructions on every plan (https://support.claude.com/en/articles/9517075-what-are-projects). ChatGPT Projects hold files and instructions, can be shared on Free, and support project-only memory (https://help.openai.com/en/articles/10169521-projects-in-chatgpt). No source on either platform says a connector or plugin can read or write project files directly: **NOT FOUND**. **INFERENCE:** a user could paste `lore.md` into a Project so the assistant reads it, and the assistant could pass the relevant parts to tools as arguments. The tool can't fetch the file itself, and edits made in chat would not flow back on their own.
- Claude artifacts "can store data between sessions", up to 100 MB by default, but an artifact reading connected apps is paid-plan and web/desktop only (https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them). This is a separate product from connectors.

## 6. Directory listing and private distribution

### Claude

- Submit at `claude.ai/directory/manage`. "Anyone on a paid Claude plan can submit." Requirements: an HTTPS remote server, OAuth 2.0 if tools act on a user's account (or no auth for public data), a `title` and `readOnlyHint`/`destructiveHint` on every tool, tested as a custom connector, documentation and privacy-policy URLs, a support contact, an icon, 3–5 PNG carousel screenshots for an MCP App, and seven policy acknowledgments. "Anthropic scans your submission automatically … and, by default, lists it as a Community connector". Some submissions also get a human review: https://claude.com/docs/connectors/building/submission
- Directory terms and policy: https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms and https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy (linked from the submission page; not fetched)
- Unlisted or private: yes. A custom connector by URL, "with no review by Anthropic", shareable as an install link (https://claude.com/docs/connectors/building and https://claude.com/docs/connectors/building/directory-vs-custom). It appears as **Custom**, is never suggested in-chat, and can't use file transfers or Anthropic-held OAuth credentials.

### ChatGPT

- Submission: organization owners, or members with "Apps Management Write", can submit. "Complete individual or business verification". Website, support, privacy-policy and terms-of-service URLs are all required. "Initial MCP app review requires exactly five positive and three negative cases". A video walkthrough is required. If sign-in is required, provide a test account that works "immediately without MFA approval, email or SMS codes, magic links". Auth must be none, OAuth or mixed, with no API keys: https://developers.openai.com/apps-sdk/deploy/submission
- Guidelines: "Trial or demo plugins will not be accepted". There's a published privacy policy, minimum data collection, and no ads. Plugins may not facilitate "Real-money gambling services … sportsbook wagers". "Do not scrape external websites, relay queries, or integrate with third-party APIs without proper authorization": https://developers.openai.com/apps-sdk/app-submission-guidelines
- Unlisted or private: for workspaces, new plugins "start private" and can be shared "Only those invited", "Anyone in this workspace with the link", or in the workspace directory (https://help.openai.com/en/articles/20001256-plugins-in-chatgpt). For personal accounts, a custom MCP plugin is private to its creator and web only (article 12584461). Sites-hosted plugins can't be shared from personal accounts (article 20001547). **NOT FOUND:** any unlisted public-plugin link for personal accounts.

## 7. Prior art: fantasy-football MCP servers

Listed as found on GitHub (2026-11-30). I did not review them, and none is endorsed.

- Sleeper: https://github.com/FloSchl8/sleeper-mcp, https://github.com/anthonybaldwin/sleeper-api-mcp, https://github.com/GregBaugues/tokenbowl-mcp, https://github.com/chris-hajjar/sleeper-mcp, https://github.com/MichaelCrowcroft/fantasy-football-mcp, https://github.com/jbarkie/fantasy-football-mcp (read-only, Cloudflare Workers, for Claude), https://github.com/bryantbackus/sleeper-api-gateway
- ESPN: https://github.com/ChadPapineau/espn-fantasy-football-mcp, https://github.com/nscaamano/espn-fantasy-mcp, https://github.com/jolfr/fantasy-football-mcp, https://github.com/carsondeas/espn-fantasy-football-mcp
- Yahoo: https://github.com/ChadPapineau/yahoo-fantasy-football-mcp, https://github.com/derekrbreese/fantasy-football-mcp-public, https://github.com/carterfawson/fantasy-football-mcp, https://github.com/brettadams0/yahoo-fantasy-mcp, https://github.com/spilchen/yahoo_fantasy_mcp
- Multi-platform analysis: https://github.com/jeremylach2/fantasyFootballMCP

## Implications for Lazy Pundit

Everything below is inference from the facts above. It is not a cited fact.

### What every route needs

- **A hosted remote MCP server** (Streamable HTTP, HTTPS on 443, public). The current CLI runs on the pundit's own machine and holds league data, `lore.md` and past rankings on disk. A phone route moves all of that onto a server. Lazy Pundit's core (pull, stats, evidence IDs, ordering, rendering Tabloid and Broadcast PNGs) would sit behind tools.
- **Server-side per-user storage** for league config, lore, past rankings and ESPN/Yahoo credentials. Neither host offers durable storage the tool can reach.
- **A user identity**, meaning OAuth sign-in with CIMD (both hosts prefer it) or DCR, or else no auth. A no-auth server can only key users on something they type, such as a Sleeper league ID, which is fine for public Sleeper data but can't hold private lore or ESPN/Yahoo credentials safely.
- **No server-side LLM.** The host assistant writes the blurbs from tool output (stats plus evidence IDs plus lore), and the grounding check runs server-side when the draft is submitted back through a tool.

### Claude: minimal shape

- One remote MCP server added as a **custom connector**, sent to friends as a prefilled install link (Free plan allows one). No review. The friend adds it on the web, or on the phone in beta, and then uses it in the iOS/Android app.
- Tools: `pull_league`, `get_week_evidence` (stats plus lore), `submit_draft` (grounding check), `reorder`, `publish`.
- The image: an **MCP App view** that shows the rendered ranking. It opens fullscreen for drag-to-reorder, since inline vertical drags scroll the chat on mobile, and saves the PNG through `app.downloadFile` where the host offers it, falling back to copyable text where it doesn't. Tool-result file transfers would need a directory listing, Anthropic-approved storage hosts and MCP 2026-07-28, so they're a later step.
- Stores: everything (see above). A Claude Project could hold lore for the chat, but the server can't sync it.

### ChatGPT: minimal shape

- The same MCP server, made an MCP App so the same view can serve both hosts.
- For friends on personal plans, it has to be a **published plugin**: verified publisher, privacy policy and terms of service, a demo account with sample league data, 5+3 review cases, a video, and working on mobile. No API-key auth. Custom MCP by URL is web only and gated to Business/Enterprise/Edu, or Pro read-only, so it's a fine maintainer test bed but not a friend route.
- The image: widget plus `getFileDownloadUrl` or `openExternal` to a hosted PNG. How saving works on mobile is unverified.

### Open questions

1. Does Claude iOS/Android offer `downloadFile` to MCP App views, and what does the save look like (share sheet, Photos, Files)? This needs a test on a phone.
2. Does an MCP `image` content block in a tool result render in either phone app, and can the user long-press to save or copy it?
3. Can a ChatGPT Plus user add a custom MCP server at all as of today? The help center names only Pro, Business and Enterprise/Edu.
4. Will OpenAI review accept a plugin that reads ESPN/Yahoo private league data through user-supplied cookies or tokens ("third-party APIs without proper authorization")? Sleeper's public API is the safer first platform.
5. Hosting cost and data-protection duty: lore is free text about real people, so a hosted store needs a privacy policy and a deletion path.
6. ESPN private-league cookies and Yahoo OAuth would have to be collected inside the integration's own sign-in flow. Is that acceptable to users, and to the reviewers?
7. Is a phone-first friend better served by a hosted web page (no assistant), with the assistant route as an add-on? These sources don't decide that.
