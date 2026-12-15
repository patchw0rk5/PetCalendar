# Pet Calendar design spec

A short, enforceable spec. Tokens live as CSS variables at the top of `index.html`.
If a value isn't here, use the nearest token rather than a new number.

## Spacing (4-pt grid)

| Token | px | Use |
|---|---|---|
| `--s1` | 4 | icon to label, dot gaps |
| `--s2` | 8 | inside chips, between tight rows |
| `--s3` | 12 | gap between a control and its neighbour (Apple: ~12 pt around bezelled controls) |
| `--s4` | 16 | card padding, screen side margin |
| `--s5` | 24 | between sections |
| `--s6` | 32 | top of screen, big separations |

Touch targets are at least 44 × 44 px, even when the visible shape is smaller (a 26 px tick circle sits in a 44 px row).

## Colour (roles, not hues)

| Role | Light | Dark | Contrast (checked) |
|---|---|---|---|
| Background | `#edf2f8` mist | `#121821` | |
| Surface (cards, sheets) | `#ffffff` | `#1b2330` | |
| Text | `#1b2633` | `#e6ecf4` | 15.3:1 / 13.9:1 |
| Secondary text | `#586577` | `#9dabbd` | 5.9:1 on white, 5.3:1 on mist / 6.8:1 |
| Accent (the one interactive colour) | `#2459a3` blue | `#7fb0f0` | 6.9:1 on white / 7.0:1 |
| On accent (text on blue buttons) | `#ffffff` | `#0d1622` | 6.9:1 / 8.1:1 |
| Warning | `#a87a00` | same | 3.9:1 on white, 3.4:1 on mist (graphics need 3:1) |
| Danger | `#d64534` (dot), `--danger-text` `#b3261e` | `--danger-text` `#ff8a80` | 6.5:1 text |
| Highlight | `#f2b84b` marigold | same | Decorative only, never text or a lone status signal (2.1:1) |

Every colour is a CSS variable with a light and a dark value. Never hard-code `#fff` or a hex colour in a component: use a role. Both modes are checked by an automated contrast scan of every screen (`/tmp/scripts/contrast.js` during development).

Rules: use the accent only for things you can tap or for the current tab or day. Use warning and danger only for health status. Never show status by colour alone: always pair it with words ("Keep a close eye") or an accessible label.

## Type scale

| Token | Size | Weight | Font | Use |
|---|---|---|---|---|
| `--t-title` | 2rem / 32px | 700 | Bricolage Grotesque | Screen title (one per screen) |
| `--t-section` | 1.125rem / 18px | 700 | Bricolage Grotesque | Card and section headings |
| `--t-body` | 1rem / 16px | 400 | system | Rows, form values |
| `--t-meta` | 0.875rem / 14px | 400 | system | Secondary lines, progress |
| `--t-caption` | 0.75rem / 12px | 500 | system | Tab bar labels, pet names under photos |

Line height is 1.2 for headings and 1.4 for body text. Nothing goes below 12px (Apple's iOS minimum is 11 pt). Use at most two weights per screen.

## Radii

| Token | px | Use |
|---|---|---|
| `--r-s` | 8 | inputs, small buttons |
| `--r-m` | 12 | menus, segmented control |
| `--r-l` | 16 | cards, sheets (top corners) |
| `--r-pill` | 999 | chips, tick circles, avatars |

Elevation: cards have no border and no shadow. Only floating things (menus, sheets) get a shadow.

## Motion

| Token | Value | Use |
|---|---|---|
| `--m-fast` | 150ms | tick, press, colour change |
| `--m-base` | 250ms | menu and sheet enter |
| `--m-exit` | 200ms | anything leaving (exits are faster than entrances) |
| `--ease` | `cubic-bezier(0.2, 0, 0, 1)` | standard |
| `--ease-in` | `cubic-bezier(0.05, 0.7, 0.1, 1)` | entering elements (decelerate) |

Animate only `transform` and `opacity`. With Reduce Motion on, slides become fades and nothing loops.

## Components

**Navigation.** The bottom tab bar has 3 to 5 single-word tabs, each with an icon and label, and it never hides except under a sheet. Tabs navigate; they don't act. "Add" is an action, so it should move out of the tab bar (see Next).

**Loading.** Show nothing for under 1 second. A full-screen first load longer than that gets the paw loader. A single slow card gets an inline spinner. Anything over 10 seconds needs progress. A loader never covers content that has already arrived.

**Onboarding.** Value first: no tour, no sign-up wall. A first run lands on Today, with an empty state that has one action, "Add your first pet". Ask for sign-in only when it protects something, from Settings.

**Empty states.** Say what goes here, and give one button that fills it.

## Next (not built yet)

- Move "+ Add" from the tab bar to the title bar, or make it a floating button, so the tab bar is navigation only.
- Swap the hard-coded sizes in the other screens for the tokens above (Today is done).

Sources: Apple HIG [Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars) and [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility); NN/g [Skeleton screens](https://www.nngroup.com/articles/skeleton-screens/); Material 3 easing values are from memory of the M3 spec.
