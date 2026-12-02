# botticelli: visual identity

Hand-coloured scientific plates in the spirit of 17th–19th-century copperplate engravings: geological cross-sections, celestial charts and naturalist specimen plates. Aged paper, Latin inscriptions in Roman capitals. All artwork is original, generated for this project (OpenAI gpt-image-2.5, Dec 2026) and typeset by hand. It is not taken from any brand.

## The system

| Piece | File | Role |
|---|---|---|
| **Mark** | `mark.png` (1024²), `mark-512.png`, `favicon-64.png` | A scallop shell whose ribs are the pigments of the palette. Used for the avatar, favicon and small sizes. |
| **Lockup** | `wordmark.png` (860×260), `mark-transparent.png` | Mark + BOTTICELLI in Cinzel over the vermilion rule. Used for headers, slides and docs covers. The wordmark is typeset, never generated. |
| **Emblem** | `emblem.jpg` | The rich version: each rib is a picture strip with an engraved vignette, the many references that make one whole. Used for the wiki home and docs covers. |
| **Banner** | `banner.jpg` (typeset), `banner-blank.jpg` (empty cartouche) | *Sectio Referentiarum*: a mountain made of stacked picture cards. Templates and reposts crumble at the bottom, selected images and palettes are the middle strata, and a seam of gold sits at the summit. That is the product: dig through the noise, keep the gold. |
| **Social preview** | `social-preview.jpg` (1280×640) | Repository social card. Set it in GitHub → Settings → Social preview. |
| **Docs plates** | to come (M8) | Naturalist specimen plates ("TAB. I"), numbered callouts, pigment swatches. See `explorations/r1/C1.jpg`. |

## Palette — *Pigmenta*

![swatches](./swatches.png)

| Name | Hex | Use |
|---|---|---|
| Charta | `#EFE3C8` | Paper, backgrounds, the halo behind labels |
| Sepia | `#3A2A1C` | Ink: text, rules, line art |
| Rosa madderi | `#C47B6C` | Pigment |
| Ochra | `#D2A653` | Pigment |
| Salvia | `#8E9F78` | Pigment |
| Caeruleum | `#62809B` | Pigment, links |
| Vermillio | `#B4432E` | The red rule: one accent per piece, like the meridian on a chart |
| Aurum | `#C49A2C` | Gold leaf, reserved for "the selected" (the top stratum, the saved refs) |

Use one or two saturated pigments per piece. Paper and sepia carry everything else.

## Type

- **Display / inscriptions:** [Cinzel](https://fonts.google.com/specimen/Cinzel) (OFL), Roman inscriptional capitals. Latin labels use classical spelling (V for U, Æ ligature): `AVRVM`, `PALETTÆ`.
- **Labels on artwork:** Cinzel 20 px in Sepia, with a 6 px Charta halo behind it, as in a period engraving.
- **Body (docs, moodboard):** a book serif in mixed case. Cinzel is never used for running text.

## Rules

- Generated art carries **no generated lettering**: words are always typeset afterwards, so they stay crisp and correct.
- No anachronisms in the plates (no phones, screens or UI). The product appears as its metaphor: strata, orbits, specimens.
- The moodboard HTML (M3b) and the wiki inherit Charta, Sepia and the one-red-rule accent.

## Explorations

`explorations/r1/` holds the first six routes (A celestial, B strata, C shell). The approved system is B1 + C2 + C1, chosen on 2026-12-02.
