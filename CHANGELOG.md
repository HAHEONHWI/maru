# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0](https://github.com/chaeyn/maru/compare/v0.4.0...v0.6.0) (2026-11-17)


### Features

* **assistant:** add maru-mail-send skill for approval-gated Gmail send ([a096411](https://github.com/chaeyn/maru/commit/a096411f295f1402b19aacc942c5799ab6b3fcec))
* **assistant:** send email from a bot only after the user approves the draft ([#161](https://github.com/chaeyn/maru/issues/161)) ([35cd80c](https://github.com/chaeyn/maru/commit/35cd80c21216021dbcd139fe890a3c0f9709b611))
* **desktop:** add Models & accounts settings ([f63c955](https://github.com/chaeyn/maru/commit/f63c95575c9400039c5d3798d205db5ca0f6a658))
* **desktop:** add Models & accounts settings ([#201](https://github.com/chaeyn/maru/issues/201)) ([aee0b35](https://github.com/chaeyn/maru/commit/aee0b35740ab25a0c422eb102079b1130f7f8ae3))
* **desktop:** add Stable and Development update channels ([d04d487](https://github.com/chaeyn/maru/commit/d04d487458c24447d5ab1d00455e8a587a1490a1))
* **desktop:** bot computer and bot info ([#239](https://github.com/chaeyn/maru/issues/239)) ([a025c33](https://github.com/chaeyn/maru/commit/a025c3392c41128dcac2b277524163508e03e0ee))
* **desktop:** bot computer preview and takeover ([9503b76](https://github.com/chaeyn/maru/commit/9503b76181030922fac8bf2aa2215a87beb755d9)), closes [#238](https://github.com/chaeyn/maru/issues/238)
* **desktop:** bot info panel and bot computer status ([c904a9e](https://github.com/chaeyn/maru/commit/c904a9eaad550e97ad6c793eec6b9a966a0fd146)), closes [#238](https://github.com/chaeyn/maru/issues/238)
* **desktop:** bot roster sidebar, one conversation per bot, delete bots ([28a6921](https://github.com/chaeyn/maru/commit/28a6921e267ffa848220462394ba3caf1e4cfe58))
* **desktop:** bot roster sidebar, one conversation per bot, delete bots ([#202](https://github.com/chaeyn/maru/issues/202)) ([3f3e595](https://github.com/chaeyn/maru/commit/3f3e5957e4bd25aded96b060ca4f63ce072ac62b))
* **desktop:** bot-to-bot messages and group chats ([591a689](https://github.com/chaeyn/maru/commit/591a689c6802a092b683a5791ee9e4d0153355dc))
* **desktop:** bot-to-bot messages and group chats ([#217](https://github.com/chaeyn/maru/issues/217)) ([936fa61](https://github.com/chaeyn/maru/commit/936fa6180869ca3eb0f796d1d219c08287612682))
* **desktop:** choose an accent and frost the window chrome ([6b8c590](https://github.com/chaeyn/maru/commit/6b8c590d7ca69ecae1942fe256207350e934a086))
* **desktop:** choose an accent and frost the window chrome ([#210](https://github.com/chaeyn/maru/issues/210)) ([db176cb](https://github.com/chaeyn/maru/commit/db176cbf4710f4f358fe332c11004839f7ee9c88))
* **desktop:** Cmd+T opens a new tab with a pane picker ([#199](https://github.com/chaeyn/maru/issues/199)) ([ee38df9](https://github.com/chaeyn/maru/commit/ee38df985aca5927f82a6596ab910e3c33616860))
* **desktop:** collapse redundant single-pane chat header and quiet conversation chrome ([7c59cf3](https://github.com/chaeyn/maru/commit/7c59cf3a3892c43bdd4fea5a5770e453ae56d006))
* **desktop:** continue numbered and bulleted lists in the composer ([87b4eed](https://github.com/chaeyn/maru/commit/87b4eedcea1d9436c87c9a91be73d0852ef166f6))
* **desktop:** continue numbered and bulleted lists in the composer ([#176](https://github.com/chaeyn/maru/issues/176)) ([3998a3f](https://github.com/chaeyn/maru/commit/3998a3f0a9e3d00532f86f88a5512ed4c7149bb1))
* **desktop:** enlarge settings and open them with Cmd+, ([fd7bb5d](https://github.com/chaeyn/maru/commit/fd7bb5dd001e3bb84380ba2c3b34a5139459058f))
* **desktop:** enlarge settings and open them with Cmd+, ([#221](https://github.com/chaeyn/maru/issues/221)) ([23c247d](https://github.com/chaeyn/maru/commit/23c247d24918d5695d898553934bc018181bccd8))
* **desktop:** inline Worker rows, Worker pane, and Workers rail ([#232](https://github.com/chaeyn/maru/issues/232)) ([d5ceb38](https://github.com/chaeyn/maru/commit/d5ceb3824b3b4147abf54f90f4a69ee845eb34a8))
* **desktop:** inline Worker rows, Worker pane, and Workers rail ([#232](https://github.com/chaeyn/maru/issues/232)) ([#236](https://github.com/chaeyn/maru/issues/236)) ([c8df0f0](https://github.com/chaeyn/maru/commit/c8df0f0c7648372b6aedbfc09498a90f0662bf98))
* **desktop:** list and watch orchestrated jobs via Gateway ([#232](https://github.com/chaeyn/maru/issues/232)) ([ca8219a](https://github.com/chaeyn/maru/commit/ca8219abc21c77d945e7b22c1837202cabb53951))
* **desktop:** live job cards, Jobs rail, and roster subtitles ([#232](https://github.com/chaeyn/maru/issues/232)) ([d598b94](https://github.com/chaeyn/maru/commit/d598b9476885d7cf9b43d921d6e62579be4f0601))
* **desktop:** memory cleanup scheduler and speaks-up events ([#212](https://github.com/chaeyn/maru/issues/212)) ([4a1adb5](https://github.com/chaeyn/maru/commit/4a1adb507eb5adb0a5acee4c209b0bca94ff3a1f))
* **desktop:** memory cleanup scheduler and speaks-up events ([#212](https://github.com/chaeyn/maru/issues/212)) ([#219](https://github.com/chaeyn/maru/issues/219)) ([6c4d439](https://github.com/chaeyn/maru/commit/6c4d43907e0c512330736c4a20115f5ddec74780))
* **desktop:** memory folder layout, migration, and typed IPC ([#212](https://github.com/chaeyn/maru/issues/212)) ([73a5a3f](https://github.com/chaeyn/maru/commit/73a5a3f0a0ab05937ba0a1958fd7d60cd8fe7e33))
* **desktop:** merge routine cards and system events into bot conversations ([ec68a08](https://github.com/chaeyn/maru/commit/ec68a0817a3a4af2b75293c0fb92472bc46e02f8))
* **desktop:** open a new pane picker with Cmd+T / Ctrl+T ([8a144cd](https://github.com/chaeyn/maru/commit/8a144cdf9fb6e1605f9ce84f3ed83ed68ba15ea8))
* **desktop:** opt-in development update channel from main ([#175](https://github.com/chaeyn/maru/issues/175)) ([d62668e](https://github.com/chaeyn/maru/commit/d62668e131d0da739bf671df92b2dded05ea72e8))
* **desktop:** plus creates a bot, lean workspace UI ([#237](https://github.com/chaeyn/maru/issues/237)) ([3494069](https://github.com/chaeyn/maru/commit/3494069f46636990fb3fe64cf22e83c5a23c009d))
* **desktop:** preview images and show files with type icons in chat ([#168](https://github.com/chaeyn/maru/issues/168)) ([02e46f4](https://github.com/chaeyn/maru/commit/02e46f471faac33f8e0043fccfb87eb8bd1ae0d5))
* **desktop:** preview images and typed file cards in chat ([737cc5b](https://github.com/chaeyn/maru/commit/737cc5b2c96359cc9956ec4280d224b46df602e7))
* **desktop:** replace New chat icon with New bot flow and composer New topic ([d2883f0](https://github.com/chaeyn/maru/commit/d2883f0d8099e55f51b4d0fc65875f1e8e3f1921))
* **desktop:** responsive roster sidebar with avatar rail ([57ca0ea](https://github.com/chaeyn/maru/commit/57ca0ea0edd381557a053b280e1daa95d17a5d8b))
* **desktop:** responsive roster sidebar with avatar rail ([#229](https://github.com/chaeyn/maru/issues/229)) ([ad294c3](https://github.com/chaeyn/maru/commit/ad294c3b384a5063ec64a9dfb097a45ec9bdb89b))
* **desktop:** routine results and system events inside each bot's conversation ([#206](https://github.com/chaeyn/maru/issues/206)) ([c9e61c0](https://github.com/chaeyn/maru/commit/c9e61c08c826e34b8343c0b4cd668f56137ed50a))
* **desktop:** Settings → Account with shared tools and skills ([803c14e](https://github.com/chaeyn/maru/commit/803c14ed377d8552764b626ed219d5744da01acb)), closes [#238](https://github.com/chaeyn/maru/issues/238)
* **desktop:** Settings Memory page with type tabs and history ([#212](https://github.com/chaeyn/maru/issues/212)) ([2ac2b0f](https://github.com/chaeyn/maru/commit/2ac2b0fda5e7ebfc0eb842d969b3d0222611f4f4))
* **desktop:** show only current step in live work trace ([524cc85](https://github.com/chaeyn/maru/commit/524cc85f296eb2b7d6b92dd57301f7158472ac05))
* **desktop:** treat mail send as destructive in Approvals ([503be66](https://github.com/chaeyn/maru/commit/503be66066c43abd72cd5c34eb5adf18c903a271))
* **install:** support MARU_CHANNEL=dev for the development feed ([f163c8f](https://github.com/chaeyn/maru/commit/f163c8f26a8890d813ef367534b9bef4a073e083))
* **jobs:** shared job record schema, validation, and merge ([#232](https://github.com/chaeyn/maru/issues/232)) ([580ba26](https://github.com/chaeyn/maru/commit/580ba2657a77f2d38574de8cbed16962e0189dd5))
* **skills:** maru-jobs CLI, launcher, and optional adapters ([#232](https://github.com/chaeyn/maru/issues/232)) ([f4589bd](https://github.com/chaeyn/maru/commit/f4589bda396726f5be39304c97ed7334d158f5d1))
* **skills:** present maru-jobs as Workers with control inbox ([#232](https://github.com/chaeyn/maru/issues/232)) ([96683ac](https://github.com/chaeyn/maru/commit/96683ac89a8b55cd9975d72f954580a24bdc01bb))
* **workers:** rename Jobs to Workers and add control channel ([#232](https://github.com/chaeyn/maru/issues/232)) ([64106c3](https://github.com/chaeyn/maru/commit/64106c3bc50e1217588f3e3372854b9cc6c86f41))


### Bug Fixes

* **ci:** restore the mac keychain search list with real paths ([83fcca7](https://github.com/chaeyn/maru/commit/83fcca728b2b55093d890f81b3f750c396a7306c))
* **ci:** restore the mac keychain search list with real paths ([#188](https://github.com/chaeyn/maru/issues/188)) ([e65b975](https://github.com/chaeyn/maru/commit/e65b97516af15748382c14bf1de6a2ae14b940d9))
* **ci:** shard PR tests and cache node_modules ([806ea8f](https://github.com/chaeyn/maru/commit/806ea8fa1aae581cccf87d5886fb73ada68d8d37))
* **ci:** sign mac builds by certificate hash ([587630a](https://github.com/chaeyn/maru/commit/587630afd8c897c0db7c8c1b6f80a8ab3eaddda8))
* **ci:** sign mac builds by certificate hash ([#207](https://github.com/chaeyn/maru/issues/207)) ([e704a6c](https://github.com/chaeyn/maru/commit/e704a6c88244012d2e314ae06d6064f2f3cbeed8))
* **desktop:** align Agent fixtures after main merge ([dcca4fa](https://github.com/chaeyn/maru/commit/dcca4fa37ca74fcd5c5f2bc9d7829a2ef6079cca))
* **desktop:** align image layout test fixtures after main merge ([de3613e](https://github.com/chaeyn/maru/commit/de3613eae4d1752b3853f462ec5f4f575f90268a))
* **desktop:** Briefings shows a feed, not the scheduler prompt as chat ([#170](https://github.com/chaeyn/maru/issues/170)) ([6b11a59](https://github.com/chaeyn/maru/commit/6b11a59b4e35f8b9d888435635e85c2a8708230d))
* **desktop:** clean up the reply preview in the composer ([56aa299](https://github.com/chaeyn/maru/commit/56aa299e4d3f088f33332bbd06f0711c8c8b86e3))
* **desktop:** clean up the reply preview in the composer ([#189](https://github.com/chaeyn/maru/issues/189)) ([6334eb1](https://github.com/chaeyn/maru/commit/6334eb1af62022c5fb9e63696501b86236c63248))
* **desktop:** collapse consecutive empty topic dividers and omit trailing dividers ([0c11b57](https://github.com/chaeyn/maru/commit/0c11b5731e04a4429725b62e8ebbbcf9f98eef9f))
* **desktop:** composer input stays one line tall while typing ([#159](https://github.com/chaeyn/maru/issues/159)) ([faf07ea](https://github.com/chaeyn/maru/commit/faf07ea769284ad9cdd1884deb713bf07a9ac3f4))
* **desktop:** fold silent internal work into system events ([dcce09b](https://github.com/chaeyn/maru/commit/dcce09bb9f6e71ad8151e14fe366e83db9819e53))
* **desktop:** fold silent internal work into system events ([#226](https://github.com/chaeyn/maru/issues/226)) ([d0003bc](https://github.com/chaeyn/maru/commit/d0003bc42ddd26b6aa34347a332967d131a3841a))
* **desktop:** keep scheduler prompts out of session previews ([bf81ac0](https://github.com/chaeyn/maru/commit/bf81ac059ad057ee98abb844b65f40fa424b1701))
* **desktop:** let composer input grow with typed content ([be3fb01](https://github.com/chaeyn/maru/commit/be3fb01b3337fbb782555264cf658f42830ee8f7))
* **desktop:** make live subagent step interactive and format code ([cdbc58f](https://github.com/chaeyn/maru/commit/cdbc58f88b711f6e6b797a3ecdb9dd873a4fe659))
* **desktop:** present browser pane as consistent Chrome for Gmail ([ddac20d](https://github.com/chaeyn/maru/commit/ddac20dc514e93008508e5f248f631212a2b5817))
* **desktop:** present browser pane as consistent Chrome for Gmail ([#185](https://github.com/chaeyn/maru/issues/185)) ([c47a5c9](https://github.com/chaeyn/maru/commit/c47a5c9b6f246e820ea9f7bef1ab2444d8bc2d97))
* **desktop:** propagate appearance theme and accent live to sidebar and chrome ([3a78079](https://github.com/chaeyn/maru/commit/3a780799eeab648331a18b2aec8754be14b6439b))
* **desktop:** rename botComputer module that collided with BotComputer.tsx on macOS ([ade339b](https://github.com/chaeyn/maru/commit/ade339b185d74b9cb21556c6c9ce68c3940f2633))
* **desktop:** rename botComputer module that collided with BotComputer.tsx on macOS ([#240](https://github.com/chaeyn/maru/issues/240)) ([adbb2ff](https://github.com/chaeyn/maru/commit/adbb2ff586d94e2f9e067a15ae19f354addf663c))
* **desktop:** restore truncated import strings from main merge ([6fa4f5f](https://github.com/chaeyn/maru/commit/6fa4f5fe16599ad0f44209c79e0c2c4935cce82e))
* **desktop:** restore truncated import strings from main merge ([8f9e7c0](https://github.com/chaeyn/maru/commit/8f9e7c06abe12f4f335d4b16d92f32568760834b))
* **desktop:** restore truncated import strings from main merge ([b08b9bf](https://github.com/chaeyn/maru/commit/b08b9bf5c9e07139e6ac989911ed1b5393e5901f))
* **desktop:** show attached image thumbnails in the composer ([6aa02fc](https://github.com/chaeyn/maru/commit/6aa02fcbbf2691c10e425ee6b8098a39f2494d06)), closes [#184](https://github.com/chaeyn/maru/issues/184)
* **desktop:** show attached image thumbnails in the composer ([#186](https://github.com/chaeyn/maru/issues/186)) ([32eef33](https://github.com/chaeyn/maru/commit/32eef334faf5b454375cd0ddd07dfdc28d3f6de0))
* **desktop:** show Briefings as a feed, not a scheduler chat ([e2b548c](https://github.com/chaeyn/maru/commit/e2b548cd610b8de5f8623a1e22c35ac10ab0ba9f))
* **desktop:** show internal notices as system events, not user bubbles ([71b7706](https://github.com/chaeyn/maru/commit/71b7706904acfbf8759d21750efa34cbc294e915))
* **desktop:** show internal notices as system events, not user bubbles ([#197](https://github.com/chaeyn/maru/issues/197)) ([80bd25d](https://github.com/chaeyn/maru/commit/80bd25ded0d5f31e7e614bbec609fa2765cfc0bc))
* **desktop:** show message images above the text bubble with preview actions ([e204398](https://github.com/chaeyn/maru/commit/e20439892b02f802ebc73417b47c72382439bd68))
* **desktop:** show message images above the text bubble with preview actions ([#204](https://github.com/chaeyn/maru/issues/204)) ([14cfb9a](https://github.com/chaeyn/maru/commit/14cfb9afc2e1e8ba392e8f99f3b7f18063e3f71d))
* **desktop:** show message-tool delivery-mirror replies in chat ([7bd24b2](https://github.com/chaeyn/maru/commit/7bd24b224ea3c20ede818c374be1a2a7631e8d33))
* **desktop:** show message-tool delivery-mirror replies in chat ([#178](https://github.com/chaeyn/maru/issues/178)) ([acca077](https://github.com/chaeyn/maru/commit/acca0771bcdd6e8138ed1034b60f1f614e7f26b3))
* **desktop:** show pane focus ring only with multiple panes ([3d4931e](https://github.com/chaeyn/maru/commit/3d4931e6b5b7796fe90e22f9f51c03bfaaf95bd3))
* **desktop:** show pane focus ring only with multiple panes ([#171](https://github.com/chaeyn/maru/issues/171)) ([4332d31](https://github.com/chaeyn/maru/commit/4332d31db79a071d2a2174e5d7862a8c95059741))
* **desktop:** simplify the activity rail into one list ([605a3d7](https://github.com/chaeyn/maru/commit/605a3d7d0d39bd2b4e59a9060fb7cc95f3b36a5e))
* **desktop:** simplify the activity rail into one list ([#200](https://github.com/chaeyn/maru/issues/200)) ([62245fa](https://github.com/chaeyn/maru/commit/62245fa491831be37b98500dd3d0dd74516ed1e9))
* **desktop:** stick conversation scroll to bottom by user intent ([cbdc4d1](https://github.com/chaeyn/maru/commit/cbdc4d1c8d610a80f61a4e504406507f553bc882))
* **desktop:** stick conversation scroll to bottom by user intent ([#213](https://github.com/chaeyn/maru/issues/213)) ([6f08231](https://github.com/chaeyn/maru/commit/6f082316771cc18297578b86ed1acb04dbec8959))
* **desktop:** stub group/agent-to-agent API in MemorySettings tests ([5b8bdfa](https://github.com/chaeyn/maru/commit/5b8bdfa4166c2fa8a7a9f6e5fd8e20aa8a61dde0))
* **desktop:** supply workers stubs in MemorySettings test env ([52b6e01](https://github.com/chaeyn/maru/commit/52b6e01e7415a409ff723f855e792b7c5043b48c))
* **desktop:** supply workers stubs in MemorySettings test env ([dc0719e](https://github.com/chaeyn/maru/commit/dc0719ec2565871f73acdfe28c3bbd4dec06d0cb))
* **desktop:** tighten renderer CSP for image previews ([0f0335a](https://github.com/chaeyn/maru/commit/0f0335a933aca5f13b47b1e34773b4f7f24eac54))
* **desktop:** wrap Thread tests in AssistantContext ([264e7db](https://github.com/chaeyn/maru/commit/264e7db2126b1f11ed37fb212edcddf7f6fb3916))
* **release:** accept dev-*.yml updater metadata in the development build ([122835a](https://github.com/chaeyn/maru/commit/122835abd5ea39452b207df365b551990021e55e))
* **release:** accept dev-*.yml updater metadata in the development build ([#177](https://github.com/chaeyn/maru/issues/177)) ([3228935](https://github.com/chaeyn/maru/commit/32289350eb2886dc9c16dff977fd0feac5fa125e))


### Miscellaneous Chores

* release 0.6.0 ([7466b49](https://github.com/chaeyn/maru/commit/7466b49f0ae1fdaf8387ab22228dfdb5d7dd5c43))

## [0.4.0](https://github.com/chaeyn/maru/compare/v0.3.0...v0.4.0) (2026-11-17)


### Features

* **desktop:** browse the web in a pane next to the chat ([#143](https://github.com/chaeyn/maru/issues/143)) ([5d2d0f3](https://github.com/chaeyn/maru/commit/5d2d0f3488f611df6b272d7d13406c8e39b1a3d3))
* **desktop:** browser address normalize and suggestion ranking ([8b5056f](https://github.com/chaeyn/maru/commit/8b5056f57dea333d6d379ec71841f307c2fcd9c7))
* **desktop:** browser pane services and view (part of [#119](https://github.com/chaeyn/maru/issues/119)) ([#136](https://github.com/chaeyn/maru/issues/136)) ([9a594c6](https://github.com/chaeyn/maru/commit/9a594c6e8b2c5a5f1c6749b68a40f43c86c8e2fe))
* **desktop:** browser partition, history store, and IPC ([e6a1cd8](https://github.com/chaeyn/maru/commit/e6a1cd8c046df940e73b5db42e205e187c7232cb))
* **desktop:** BrowserView component for pane host ([fea9f84](https://github.com/chaeyn/maru/commit/fea9f8498f64e21fdacb4400f99281cd5101e5b7))
* **desktop:** come back to the same layout after a restart ([#139](https://github.com/chaeyn/maru/issues/139)) ([260c0aa](https://github.com/chaeyn/maru/commit/260c0aabab1198c7a26a347def7ddb2735a5bee5))
* **desktop:** find text in a terminal ([#125](https://github.com/chaeyn/maru/issues/125)) ([87dbfc0](https://github.com/chaeyn/maru/commit/87dbfc059489ab842429c0de62ba481ab4a99ce1))
* **desktop:** find text in a terminal pane ([6bed889](https://github.com/chaeyn/maru/commit/6bed8893e16c818f40f92567a7064aae67acb7ad))
* **desktop:** mount browser panes in the workspace ([37aa874](https://github.com/chaeyn/maru/commit/37aa874b46e4ace06c0efb9b0245944523d973c2))
* **desktop:** move, split, and focus panes from the keyboard ([eb0f005](https://github.com/chaeyn/maru/commit/eb0f005cb2e2e89e32b691fb107f32435f33ffa6))
* **desktop:** move, split, and focus panes from the keyboard ([#138](https://github.com/chaeyn/maru/issues/138)) ([16feed3](https://github.com/chaeyn/maru/commit/16feed32cc142c029cf3d5f4673228c5a1c00849))
* **desktop:** open chat and terminal links in the browser pane ([927acc4](https://github.com/chaeyn/maru/commit/927acc42760b093106f162e40613ff15ddd649f1))
* **desktop:** open links from chat and terminals in the browser pane ([#149](https://github.com/chaeyn/maru/issues/149)) ([64279cc](https://github.com/chaeyn/maru/commit/64279cc88b5c3f182ff2bf356a38550e393859e4))
* **desktop:** pop a pane out into its own window and dock it back ([dd9689b](https://github.com/chaeyn/maru/commit/dd9689bd7f381e543d7b2f5ed4fc68469c923237))
* **desktop:** pop a pane out into its own window and dock it back ([#146](https://github.com/chaeyn/maru/issues/146)) ([b08e1f3](https://github.com/chaeyn/maru/commit/b08e1f3ded853a64e9f482054e3988c57307306d))
* **desktop:** put the chat, terminals, and runs side by side in tiled panes ([#135](https://github.com/chaeyn/maru/issues/135)) ([035111a](https://github.com/chaeyn/maru/commit/035111a8b1367e9260dbfe3f58f58d6ed1564f5e))
* **desktop:** reopen terminals and run views in their panes after a restart ([775953e](https://github.com/chaeyn/maru/commit/775953ef1c35a94f876a681069baa5de00e9ee25))
* **desktop:** reopen terminals and run views in their panes after a restart ([#142](https://github.com/chaeyn/maru/issues/142)) ([36b5ec0](https://github.com/chaeyn/maru/commit/36b5ec03ce6b0c5ffc359698e21e37b1d4c52f66))
* **desktop:** restore workspace layout after restart ([c4075b3](https://github.com/chaeyn/maru/commit/c4075b384a66f77b81b07a644005425106243bbc))
* **desktop:** run workspace actions from the command palette ([d213ebf](https://github.com/chaeyn/maru/commit/d213ebf186cf5b47a6f901cc5cea07e5619cf404))
* **desktop:** run workspace actions from the command palette ([#145](https://github.com/chaeyn/maru/issues/145)) ([0caaaca](https://github.com/chaeyn/maru/commit/0caaacaac4cab11725f5dfbc8e16ece5667fce2f))
* **desktop:** serve installs and updates from public R2 ([dc6b26b](https://github.com/chaeyn/maru/commit/dc6b26b3829108551e42acf0293102399d8729c3))
* **desktop:** tell the owning bot when a run finishes ([ac87713](https://github.com/chaeyn/maru/commit/ac87713370e5d3737b4fa6eea146fbdb333b4ca3))
* **desktop:** tell the owning bot when a run finishes ([#154](https://github.com/chaeyn/maru/issues/154)) ([d6c84d0](https://github.com/chaeyn/maru/commit/d6c84d0423d917b02b7d6ba1ef22c330212db87f))
* **desktop:** tiled panes for chat, terminals, and runs ([a0242fb](https://github.com/chaeyn/maru/commit/a0242fbc3d9ed48efac886d0f58361319aadcbcd)), closes [#114](https://github.com/chaeyn/maru/issues/114)
* **desktop:** update the app automatically from GitHub Releases ([dbe8d9c](https://github.com/chaeyn/maru/commit/dbe8d9c21eeab0847f2966b3118820dbdb0c0923))
* **desktop:** update the desktop app automatically from public R2 releases ([#148](https://github.com/chaeyn/maru/issues/148)) ([ad84936](https://github.com/chaeyn/maru/commit/ad84936ff9f9218e46e4fa34765aad78fc571c74))


### Bug Fixes

* **desktop:** adapt Watching pill in narrow run panes ([5877819](https://github.com/chaeyn/maru/commit/58778192c6f35617a6ac279f3effbf8a07161f38))
* **desktop:** adapt Watching pill in narrow run panes ([#141](https://github.com/chaeyn/maru/issues/141)) ([cbf12cc](https://github.com/chaeyn/maru/commit/cbf12ccd7e3897fb6148b826248a1226cd2ab5a1))
* **desktop:** avoid TS never on window-open handler test ([c10e8a6](https://github.com/chaeyn/maru/commit/c10e8a641f855069f9d85e3ead686b8ded46c206))
* **desktop:** harden New run launch for dash prompts and timeouts ([41747d3](https://github.com/chaeyn/maru/commit/41747d37612ed884e94af692abf805806b17a50d))
* **desktop:** harden New run launch for dash prompts and timeouts ([#131](https://github.com/chaeyn/maru/issues/131)) ([6047226](https://github.com/chaeyn/maru/commit/604722627984b10a4e513c1d2f2c405bcb516d46))
* **desktop:** pass accessibleName on unavailable restored panes ([7aac63c](https://github.com/chaeyn/maru/commit/7aac63cdbeb683cb39bc16a8cb153508f323bfdf))
* **desktop:** relay pane shortcuts from browser guests ([7b5f21d](https://github.com/chaeyn/maru/commit/7b5f21d2e5d162149dbff5d6179ce4b57d0c393a))
* **desktop:** relay pane shortcuts from browser guests ([#140](https://github.com/chaeyn/maru/issues/140)) ([5566f84](https://github.com/chaeyn/maru/commit/5566f843c15b32e60f83521717853bbfc2aee394))
* **desktop:** restore sidebar toggle hits and chat pane scroll ([2d0ee51](https://github.com/chaeyn/maru/commit/2d0ee51bff067691d440898f02cef8b2a133865e))
* **desktop:** restore sidebar toggle hits and chat pane scroll ([#153](https://github.com/chaeyn/maru/issues/153)) ([22d972c](https://github.com/chaeyn/maru/commit/22d972c9f17e25ae710ae2baa506c3234c9433a1))
* release version sync and AppImage FUSE fallback ([#130](https://github.com/chaeyn/maru/issues/130)) ([743ffbe](https://github.com/chaeyn/maru/commit/743ffbeb952f5a3e36c3a64f73c613c8a80fc8e6))
* **release:** keep workspace package versions in sync with tags ([4058ef7](https://github.com/chaeyn/maru/commit/4058ef7988acfa10299ee6028fb214541905a9b1))
* **scripts:** extract AppImage when libfuse2 is missing ([0fcf3e9](https://github.com/chaeyn/maru/commit/0fcf3e90b2bc4e2cba4a5a07134df3d596f1bb62))


### Performance Improvements

* **desktop:** stay lean with many panes open ([e74222a](https://github.com/chaeyn/maru/commit/e74222acec7e47748fe5e99d37f310e4143cb6e8))
* **desktop:** stay lean with many panes open ([#150](https://github.com/chaeyn/maru/issues/150)) ([56f16a6](https://github.com/chaeyn/maru/commit/56f16a63ec0b106d8b8a01b8b0fbc4df09761491))

## [0.3.0](https://github.com/chaeyn/maru/compare/v0.2.1...v0.3.0) (2026-11-16)

### Features

- **desktop:** location-aware runs and terminals API types ([f20d610](https://github.com/chaeyn/maru/commit/f20d6108641c1317a38151bde27b8df5a6324711)), closes [#102](https://github.com/chaeyn/maru/issues/102)
- **desktop:** runs and terminals on this Mac and remote hosts at once ([06c6698](https://github.com/chaeyn/maru/commit/06c6698780d3c2dfe3df3445364d2a163d61e301)), closes [#102](https://github.com/chaeyn/maru/issues/102)
- **desktop:** runs tab lists runs and terminals per location ([ed90c46](https://github.com/chaeyn/maru/commit/ed90c460b221db423abacbe0deeeb44b9582ea01))
- **desktop:** work on this Mac and remote hosts side by side ([#103](https://github.com/chaeyn/maru/issues/103)) ([44f6c42](https://github.com/chaeyn/maru/commit/44f6c425a246fe0c104119b01945cf97c080adfb))
- **desktop:** Workspaces settings for this Mac and remote hosts ([179f350](https://github.com/chaeyn/maru/commit/179f3509598891f4ca90955fc24122714339e237))
- **scripts:** install desktop builds from GitHub Releases ([fe1c3a7](https://github.com/chaeyn/maru/commit/fe1c3a751df37a39f24f6ca89ae8c4eaf8d962cb))

### Bug Fixes

- **desktop:** keep assistant and approvals preload parameter names ([a151fbd](https://github.com/chaeyn/maru/commit/a151fbd5f0547f3031c9169a3eaf6cb28ccc6346)), closes [#102](https://github.com/chaeyn/maru/issues/102)
- **desktop:** review fixes for workspace locations ([0fd2ee2](https://github.com/chaeyn/maru/commit/0fd2ee2857115ef893ef60541f6272c6617fd521)), closes [#102](https://github.com/chaeyn/maru/issues/102)

### Performance Improvements

- **desktop:** lean runtime and safe agent leftover cleanup ([d5f245a](https://github.com/chaeyn/maru/commit/d5f245a0c532e2863671cf719f05e1fd639d4ba6))
- **desktop:** lean runtime and safe agent leftover cleanup ([#107](https://github.com/chaeyn/maru/issues/107)) ([c586f1d](https://github.com/chaeyn/maru/commit/c586f1de2faf485b135f256a449aca5710a2a6d9))

## [0.2.1] - 2026-11-16

### Fixed

- Connect with already-approved scopes when an operator.admin upgrade is pending, with a non-blocking upgrade notice (#100)

## [0.2.0] - 2026-11-16

### Added

- One-line installer from maru.chaeyn.com (#50)
- Gateway connection settings with keychain-stored token (#55)
- Attach to home-server agent runs over SSH (#58)
- Cloudflare Access service token for remote Gateway (#59)
- Pair Maru as an OpenClaw operator device for remote Gateways (#61)
- Fast signed macOS dev builds without notarization (#65)
- Unified chrome with a hiddenInset title bar (#78)
- Resizable sidebar and activity panel (#79)
- Purposeful motion across the desktop UI (#81)
- Per-agent avatar, color, and name (#82)
- View and edit agent memory and profile (#83)
- Turn routines on/off from the Activity panel (#84)
- Reply, copy, edit, regenerate, and react on messages (#85)
- maru-brief skill for morning briefings and new-mail / flow alerts (#86)
- Image thumbnails and lightbox in chat (#87)
- Message queue while a reply is in flight (#88)
- Configurable brief times (#90)
- Hide test and cron sessions from Recent by default (#92)
- Permission, model, and effort controls in the composer (#93)

### Changed

- Docs reframed Maru ULW positioning for on-prem CLI-like bots (#56)

### Fixed

- Name the real connection failure; add main log and `--diag`; run as Maru (#63)
- Remove dead space at the top of the sidebar (#80)

## [0.1.0] - 2026-11-15

### Added

- Initial 0.1.0 shipping packages: desktop, memory-import, openclaw-bridge (#53)
