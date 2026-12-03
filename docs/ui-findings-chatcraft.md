# ChatCraft-style UI findings (layout and interaction only, no assets or branding)

Sources (public): https://chatcraft.app/ , https://chatcraft.app/press/ (official press screenshots), https://chatcraft.app/guides/getting-started/ , Play Store https://play.google.com/store/apps/details?id=mattecarra.chatcraft (4.0 star, 500K+). Screenshot sheet: chatcraft-ui-reference.png (4 official press screenshots: servers, chat, map, inventory).

Pattern 1. Home is a SERVER LIST, not a dashboard. Each server is a card: icon, name, players, ping, MOTD in colour, a three-dot menu. Accounts sit on top as a swipeable card ("Accounts - swipe left or right"). One floating "+" button adds a server. Toolbar: few icons (settings, overflow). Tap a card to join.
Pattern 2. Chat is a FULL screen with a thin top bar (back arrow, title "Chat", 2-3 icons that jump to Players / Map / more). Messages in coloured text, no boxes, wrapped. Bottom: a small search/up/down row, then a pill input with a Tab button and a round Send button. The keyboard only pushes the input.
Pattern 3. Map/Movement and Inventory are SEPARATE screens, reached by icons in the top bar, not tabs under a long header. Map is a big square top-down map, with a D-pad plus Sneak toggle and a red Jump button under it, and X/Y/Z coordinates. Inventory is a plain list: item icon, name, three-dot menu (tap = left click, long press = right click) with a one-line hint on top.
Pattern 4. Everything one-handed: the primary actions (send, jump, d-pad) are in the bottom third. Top bar is only for navigation. Lots of white space, big touch targets, one accent colour.
Pattern 5. Setup is a short form (name, address, port, version with Auto-detect, offline or Microsoft account), with advanced bits (Forge etc.) hidden.

What to copy into our Node app: (1) a Servers/Bots home list of cards with live status (state dot, players or uptime, last kick reason) and a "+" button; (2) per-bot full-screen view with a slim top bar (back, bot name, icons: Chat, Map, Inventory, Controls, More) instead of 6 tabs under a toolbar; (3) chat input pinned at the bottom with Send; (4) captcha banner stays on top of any screen; (5) Start/Stop as one clear button on the bot card and in the bot screen; (6) Settings and Edit bot behind the three-dot menu.
Not copied: name, icon, colours, wording, ads, paid tiers.
