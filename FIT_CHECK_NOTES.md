# Fit Check: project notes

Everything about the Fit Check app in one place: what it is, where it lives, how it works, what has been built, and what is still open. Last updated 6 December 2026.

## What Fit Check is

Fit Check is a phone-first AI stylist web app. You photograph your clothes, Claude tags each piece and builds outfits for an occasion, and Google's Gemini image model shows you wearing them on your own photo. It is installed on the iPhone home screen like an app, and it also runs in any browser.

## Links

| What | Link |
|---|---|
| Live app (newest version, always) | https://scottcaba1125.github.io/fit-check/ |
| Code on GitHub | https://github.com/scottcaba1125/fit-check |
| Publishing history (GitHub Pages runs) | https://github.com/scottcaba1125/fit-check/actions |
| Claude API keys and billing | https://console.anthropic.com (may redirect to platform.claude.com) |
| Gemini API key (for try-on pictures) | https://aistudio.google.com/apikey |
| Google billing for the Gemini key | https://console.cloud.google.com/billing |
| Old Fit Check (Claude artifact, before the GitHub app) | https://claude.ai/artifact/AAJiugeAzDZQwDEGFxr5Pp |
| Fit Checker logo concepts (Claude artifact) | https://claude.ai/artifact/9ieXmgsmtB81c4W42FqwZF |

The old artifact version has a "Move to the new app" button that exports its closet for import into the current app (Me, then Backup, then Import backup).

## Files in the repo

| File | What it is |
|---|---|
| `index.html` | The page: layout, styles, the five tabs and the Me settings. Its `app.js?v=N` number is the app version. |
| `app.js` | All the app logic: storage, Claude calls, cut-outs, Gemini try-on, outfits, saved looks, updates. |
| `manifest.webmanifest` | Makes it installable on the home screen (name, colours, icons). |
| `fc-180.png`, `fc-512.png` | Current app icons. |
| `icon-180.png`, `icon-512.png` | Earlier icons. |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are. |
| `FIT_CHECK_NOTES.md` | This file. |

Hosting: GitHub Pages publishes the `main` branch automatically, usually within a minute or two of a change. Claude Code sessions work on a side branch (`claude/focused-heisenberg-su3aqt`) and push to `main` when you say so.

## Keys, services and costs

| Service | Used for | Key looks like | Where to enter it | Cost |
|---|---|---|---|---|
| Claude (Anthropic) | Tagging clothes, finding them in photos, building and rating outfits | `sk-ant-…` | Me tab, Claude connection | Pay per use from Anthropic credit |
| Gemini (Google) | The AI pictures of you wearing the outfits | `AQ.…` (new style) or `AIza…` (old style) | Me tab, Gemini key (AI try-on) | Needs billing turned on in Google; a few cents per picture |

- Claude model in the app: `claude-opus-5-5`, called straight from the phone with your own key.
- Gemini image model: the app picks the best one your key can use, trying `gemini-3.1-flash-image`, then `gemini-3-pro-image`, then `gemini-2.5-flash-image`.
- New `AQ.` Gemini keys: the app sends the key as an API key first and, if Google rejects that, as a bearer token, then remembers which worked.
- Keys are stored only on the device where you paste them and are sent only to their own company. They are not in backups.
- Claude and Google bill separately: Claude credit does not pay for Gemini pictures.
- API keys do not expire on their own. Make a new one only if you deleted it, shared it publicly, or the app says it is not accepted.

## Where your data lives

- Everything (closet, your photo, saved looks, keys) is stored on the device in the browser's storage. There is no account and no sync.
- The home-screen app and the same site opened in Safari have separate storage. So do the phone and the Mac.
- To move everything: Me, Backup, Export backup on one device, then Import backup on the other. Paste the keys again by hand.
- Do not delete the home-screen app or clear Safari website data to fix a problem: on iPhone that erases the closet. Export a backup first if you ever have to.

## What the app does, tab by tab

### Outfits
- Pick an occasion (Everyday, School / work, Date night, Party, Gym, Formal event) and add an optional note, then tap Style me.
- Claude looks at every piece and returns 3 to 4 outfits, each with a name, a 1 to 10 score, a colour palette, why it works, a styling tip, and a closet upgrade suggestion.
- Right after, each outfit is automatically put on your photo by Gemini, two at a time ("Dressing you…").
- On each card: Redo try-on, Show original / Show try-on, Swap pieces, a pencil to rename the look, and a heart (or double-tap) to save it.

### Try on
- Build your own outfit by picking pieces from your closet onto a quick preview of you.
- Try it on me makes a realistic Gemini picture; Show quick preview flips back.
- Rate this fit asks Claude to judge your outfit (score, palette, what works, a tip). Save keeps it in Saved.

### Saved
- Your kept looks, with their try-on pictures and names. Tap the pencil to rename; tap the heart to remove.
- Older try-on pictures made before the length fix are redone once automatically, with progress shown at the top.

### Closet
- + Add clothes: photograph or choose photos. Each piece is cut out of its background and tagged by Claude (name, type, colour, pattern, fabric, fit, formality, style, warmth).
- Categories: Pants, Button-ups, T-shirts, Shorts, Ties, Belts, Shoes, Quarter zips, Jackets / Outerwear, Other.
- Background removal runs on the phone with an AI segmentation model (about 40 MB, downloaded once), with hanger removal and a colour-based fallback. Clean up redoes older pieces.
- Each piece sits on a grey card; grey pieces get a near-black card so they stand out.
- Tap a piece to edit its name, type or colour, or touch up the cut-out with Erase and Restore brushes. Changing the colour redraws its card.

### Me
- Your reference photo (a full-body, front-facing mirror photo works best) and your style preferences.
- Claude connection (Claude key), Gemini key (AI try-on), Backup (export and import).
- The bottom of the tab shows "Fit Check version N", the version you are running.

## Preferences and decisions to remember

- No cropped clothes: tops are full length, hem at the hips covering the waistband. A jacket or quarter zip over a shirt is the same length as the shirt or slightly longer, never shorter. The word "cropped" is never sent to the image model.
- Clothing cards: grey background, or near-black when the piece itself is grey.
- Try-on runs automatically after styling; it can always be redone or compared with the original photo.
- Your photo is used by Claude only for build and proportions, never your face. For try-on pictures it is also sent to Google.
- You work mainly from the phone home-screen app and build from the Mac. You prefer Claude to do the work end to end and push changes live to `main`.

## Updating and troubleshooting

- The app checks for a newer version every time it opens or comes back to the front, and reloads itself onto it. To confirm, look for the version number at the bottom of Me.
- To check that a change has been published: open the live app link above on any device, or the GitHub actions page.
- "Google says you've hit your limit": turn on billing for the Gemini key's Google project (links above).
- "That API key isn't working. Check it in the Me tab": that is the Claude key. Paste a fresh `sk-ant-` key into Claude connection and check Anthropic credit.
- "Google didn't accept that key": that is the Gemini key. Paste it again in the Gemini box.
- No keys showing in AI Studio: you are probably signed in to a different Google account than the one that made the key. Switch accounts, or create a new key in the account you want to pay with.

## History

| Date | Change |
|---|---|
| 6 Dec 2026 | Try-on pictures no longer crop tops and outer layers; older saved try-ons redone once. |
| 6 Dec 2026 | App updates itself on open; version number shown in Me. |
| 6 Dec 2026 | Clothing cut-outs moved from white cards to grey, or near-black for grey pieces. |
| 5 Dec 2026 | Your own uploads: on-phone AI background removal with hanger removal, and related fixes. |
| 5 Dec 2026 | Cut-outs on product cards, the Try on tab (build, rate and save your own outfit), Swap pieces. |
| 5 Dec 2026 | Try-on runs automatically after styling; rename looks; support for new `AQ.` Gemini keys; key box labelled "Gemini key". |
| 4 Dec 2026 | First AI try-on with Gemini added, then rolled back, then restored the next day. |
| 4 Dec 2026 | App uploaded to GitHub: closet, Claude tagging, outfits, saved looks, backup. |
| Before 4 Dec 2026 | Original Fit Check built as a Claude artifact; logo concepts made. |

## Still open

- Gemini billing: the try-on pictures need billing turned on for the Gemini key's Google project. Check that the key shows a paid tier in AI Studio.
- Real-world check: the try-on features were tested with simulated responses; the first real pictures should be checked, especially jacket and quarter zip lengths.
- Optional: set a Google Cloud budget alert (for example 5 dollars a month).
