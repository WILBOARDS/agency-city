---
name: Agency City
description: A dark, practical workspace wrapped around a small lit town where AI agents live in houses and walk to HQ to work.
colors:
  dusk-blue: "#5b8cff"
  dusk-blue-deep: "#3b5bd1"
  dusk-blue-pressed: "#3454c8"
  dusk-blue-soft: "#9bb8ff"
  night-ink: "#10141f"
  night-slate: "#171d2b"
  night-well: "#0a0e17"
  hairline: "#26304a"
  field-line: "#5f6f98"
  white: "#ffffff"
  chalk: "#e8ecf5"
  chalk-soft: "#d7dced"
  fog: "#8b95ad"
  lamp-green: "#22c55e"
  lamp-green-soft: "#7ee2a0"
  porch-amber: "#fcd34d"
  brick-red: "#ff7b7b"
  brick-red-soft: "#ffb3b3"
  sky-info: "#93c5fd"
typography:
  title:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  panel:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.06em"
  micro:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "10.5px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.02em"
  mono:
    fontFamily: "Consolas, Cascadia Mono, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  xs: "4px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "20px"
  pill: "99px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.dusk-blue-deep}"
    textColor: "{colors.white}"
    rounded: "{rounded.md}"
    padding: "9px 18px"
  button-primary-hover:
    backgroundColor: "{colors.dusk-blue-pressed}"
  button-ghost:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.md}"
    padding: "9px 18px"
  button-dock:
    backgroundColor: "{colors.night-slate}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-dock-danger:
    backgroundColor: "{colors.night-slate}"
    textColor: "{colors.brick-red-soft}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  icon-button:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.sm}"
    padding: "5px 8px"
  dock-tab:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.fog}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  dock-tab-active:
    backgroundColor: "{colors.night-slate}"
    textColor: "{colors.chalk}"
  bubble-user:
    backgroundColor: "{colors.dusk-blue-deep}"
    textColor: "{colors.white}"
    rounded: "14px"
    padding: "10px 13px"
  bubble-agent:
    backgroundColor: "{colors.night-slate}"
    textColor: "{colors.chalk}"
    rounded: "14px"
    padding: "10px 13px"
  input-composer:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.lg}"
    padding: "10px 12px"
    height: "42px"
  token-badge-zero:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.lamp-green-soft}"
    rounded: "{rounded.pill}"
    padding: "3px 8px"
  token-badge-paid:
    backgroundColor: "{colors.night-ink}"
    textColor: "{colors.porch-amber}"
    rounded: "{rounded.pill}"
    padding: "3px 8px"
  report-card:
    backgroundColor: "{colors.night-slate}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  toast:
    backgroundColor: "{colors.night-slate}"
    textColor: "{colors.chalk}"
    rounded: "{rounded.md}"
    padding: "9px 14px"
---

# Design System: Agency City

## Overview

**Creative North Star: "The Town Model"**

Agency City is a tabletop model of a small town, lit from inside. The town is the main surface: houses with chimneys, an HQ tower with a blinking antenna, streetlights, trees, and residents who walk the pavement. Chat sits on the left and the workbench on the right, and both stay quiet so the town stays in view. The operator looks at the town to see who is working, and uses the side panels to give instructions and check results.

The mood is practical with a light touch of whimsy. Whimsy lives in the scene (smoking chimneys, drifting clouds, fireflies at night, a sun and moon that swap) and stays out of the panels. Panels are dark, tight, and plain: 1px hairlines, small type, and compact controls. Emoji stand in for icons because the residents are emoji-led, so the whole app speaks one visual language.

The system rejects the cold enterprise dashboard, where agents are rows in a table with status columns. It also rejects the neon, glowing look of a generic AI tool. Colour is spent sparingly: one blue accent for interaction, green for "on and free", amber for "paid or warning".

**Key Characteristics:**
- A dark navy interface in three tiers (ink, slate, well) divided by hairlines, not shadows.
- One interaction accent: Dusk Blue.
- A hand-built CSS town: gradients, clip-paths, and small animated details, with no images.
- Emoji as icons and as resident faces.
- Compact type: most text is 10.5 to 14px in Segoe UI, with Consolas for terminal output.
- Day and night apply to the town only. The chrome stays dark in both.

## Colors

A night-blue neutral base with one blue accent, and green and amber reserved for status.

### Primary
- **Dusk Blue** (#5b8cff): The one interaction colour for text, borders, and focus: focus rings, input focus borders, the active tab rule, selected rows, step bars, and the HQ awning. Selected states use it at about 12% over the surface (`rgba(91,140,255,.12)`).
- **Deep Dusk Blue** (#3b5bd1): Every solid blue fill that carries white text: primary buttons, the send button, the user's chat bubble, and active segments. White on it measures 5.8:1. It is also the hover border on cards and dock buttons.
- **Pressed Dusk Blue** (#3454c8): Hover state of a filled blue control.
- **Soft Dusk Blue** (#9bb8ff): Text on blue-tinted pills, such as the onboarding stage pill.

### Neutral
- **Night Ink** (#10141f): The base canvas for the chat column, the dock, and input wells.
- **Night Slate** (#171d2b): Raised surfaces: agent bubbles, active tabs, cards, toasts, and dock buttons.
- **Night Well** (#0a0e17): The deepest tier, used only for terminal output.
- **Hairline** (#26304a): Every divider and card edge. It is the main way the system separates one surface from another.
- **Field Line** (#5f6f98): The edge of every text field, input, select, and textarea. It measures 3.4:1 or more on Night Ink and Night Slate, so a field's boundary can be seen.
- **White** (#ffffff): Text on Deep Dusk Blue fills, and on selected chips.
- **Chalk** (#e8ecf5): Primary text.
- **Soft Chalk** (#d7dced): Terminal output and file contents.
- **Fog** (#8b95ad): Secondary text, hints, placeholders, inactive tabs, and meta labels.

### Status
- **Lamp Green** (#22c55e): "On, working, free". It colours the working badge on a resident, the done step bars, and the border of the zero-cost badge.
- **Soft Lamp Green** (#7ee2a0): Green text on dark: the zero-token badge, "ok" notes, and recommend banners.
- **Porch Amber** (#fcd34d): All warning text, including the token badge when real tokens are in use.
- **Brick Red** (#ff7b7b): Destructive hover and borders. Its soft variant (#ffb3b3) is all error text.
- **Sky Info** (#93c5fd): Informational text, such as renamed files in Git and notes in settings.

### Scene
The town has its own palette: sky gradients (#0b1026 to #46608f by day, #05080f to #141c3d by night), grass greens (#16321d to #265434), asphalt (#181d2c), pavement (#333c56), and window glow (#ffe9a8). These colours live in the scene and are not UI tokens. Each resident also brings its own colour through `--c` for its roof and torso.

### Named Rules
**The Lamp Rule.** Green means on, working, or free. Amber means paid or needs attention. Neither is used for decoration. A new status needs a reason to exist before it gets a colour.

**The One Accent Rule.** Dusk Blue is the only colour that means "you can act on this". A resident's own colour belongs to the resident and never replaces the accent on a control.

**The Fill Contrast Rule.** White text sits only on Deep Dusk Blue. Dusk Blue (#5b8cff) is for text, borders, and focus on dark surfaces, where it passes; behind white it measures 3.2:1 and fails.

**The Field Edge Rule.** A text field's edge uses Field Line, not Hairline. Hairline is for dividers and for edges around controls that carry a text label.

**The Tint-Not-Fill Rule.** Selected, hover, and "on" states are the accent or status colour at 10 to 18% over the surface, with a full-colour border. A solid fill is reserved for the primary action and the user's own message.

## Typography

**UI Font:** Segoe UI (with system-ui, sans-serif). It is the native Windows face and reads clean at small sizes.
**Mono Font:** Consolas (with Cascadia Mono, ui-monospace). It is used for terminal output, working-directory paths, and inline code.

The scale is small and tight. Almost everything sits between 11 and 14px, and weight does the work that size would elsewhere. Headings are bold and barely larger than body text.

### Hierarchy
- **Title** (700, 20px, 1.2, -0.01em): Wizard and settings page titles.
- **Headline** (700, 15px): The company name in the chat header.
- **Body** (400, 14px, 1.5): Chat bubbles and composer text.
- **Panel** (400, 13px, 1.5): Panel content, such as rows, lists, and form fields.
- **Caption** (400, 12px, 1.5): Notes, hints, sub-labels, and the provider line. The 11 to 12.5px range holds most secondary text.
- **Label** (700, 11.5px, 0.06em, uppercase): Section labels in the Crew panel and the settings nav title.
- **Micro** (700, 10.5px, 0.02em): Tiny status tags and badges. It is the smallest text size. Emoji glyph sizes (16 to 34px) are icons, not text, and sit outside this ramp.
- **Mono** (400, 12.5px, 1.55): Terminal output and file paths.

### Named Rules
**The Small Voice Rule.** Chrome text is 10.5 to 14px. Larger type is only for wizard and settings page titles. Hierarchy comes from weight and from `Fog` versus `Chalk`, not from size jumps.

## Layout

The app is a three-column row filling the viewport, with no page scroll. The chat column is 380px (min 320px) on the left and the city fills the middle (min 320px). The workbench dock is 400px on the right, and it starts collapsed at 0 width until the operator opens it. At 1100px and below, chat narrows to 330px and the dock floats over the city (up to 380px wide, with a shadow) instead of squeezing it. The street scales as one piece when the middle column gets too narrow. In the chat header, the title truncates and the buttons wrap beneath it when the column cannot hold both. There is no phone layout; the app is designed for a desktop browser.

Onboarding and Settings are centred overlays. The wizard shell is up to 980px wide and the settings shell is up to 920 by 680px with a 216px side nav. Both use 20px outer corners.

Spacing is compact and runs on 6, 8, 10, 12, 14, and 16px. Panels use 12 to 14px padding and 9 to 14px gaps. Page-level wizard padding reaches 24 to 28px. The town uses two CSS variables for its ground line: `--road-y` (78%) and `--curb` (22%), and every prop is anchored to them.

Breakpoints are at 1100px (narrower columns), 760px, and 400px.

## Elevation & Depth

The system is flat. Depth comes from three tiers of navy (Night Well, Night Ink, Night Slate) divided by 1px Hairline borders. Shadows appear only on surfaces that float over other content, and on a few small inset details that make fields look recessed.

### Shadow Vocabulary
- **Overlay** (`0 32px 90px rgba(0,0,0,.65)`): The onboarding and settings shells.
- **Popover** (`0 -10px 30px rgba(0,0,0,.5)`): The `@` mention popup above the composer.
- **Toast** (`0 12px 30px rgba(0,0,0,.45)`): Toast notifications.
- **Dock overlay** (`-18px 0 40px rgba(0,0,0,.5)`): The workbench dock when it floats over the city at 1100px and below.
- **Composer lift** (`0 -10px 26px rgba(0,0,0,.28)`): The composer bar over the transcript.
- **Field well** (`inset 0 1px 2px rgba(0,0,0,.4)`): Text inputs, so they read as recessed.
- **Focus glow** (`0 0 0 2px rgba(91,140,255,.16)`): Added to a focused composer field alongside the accent border.
- **Active tab rule** (`inset 0 2px 0 #5b8cff`): The top edge of the selected dock tab.

### Named Rules
**The Hairline Rule.** Separate surfaces with a 1px Hairline border first. Reach for a shadow only when a surface floats above another one.

## Shapes

Shapes are soft and consistent. The radii are CSS tokens: `--r-md` 10px (the default for buttons, inputs, and cards), `--r-lg` 12px (larger cards and fields), `--r-sm` 8px (small controls and chips), and `--r-pill` 99px (every pill, badge, and chip). Tiny details in the town (2 to 5px) are outside the scale. Wizard and settings shells use 20px. Chat bubbles use 14px, with the corner nearest the speaker cut to 4px to point at them.

Borders are always 1px. Dashed 1px borders mark system notices and empty states. Circles are used for status dots and resident heads. Houses are the one place with angular geometry: roofs are triangles cut with `clip-path`.

## Components

### Buttons
**Character:** compact and low-key. One filled button per view, and everything else is quiet.
- **Primary** (`button-primary`): Deep Dusk Blue fill, white text, 10px radius, 9px 18px padding, 600 weight. Hover moves to Pressed Dusk Blue. Disabled drops to 45% opacity with a not-allowed cursor.
- **Ghost** (`button-ghost`): A transparent or ink fill with a Hairline border and Chalk text. Used for Back, Cancel, Skip, and Close.
- **Dock button** (`button-dock`, `.dbtn`): A smaller 9px-radius button on Night Slate, with 12.5px text. Hover turns the border Deep Dusk Blue. Variants are primary (blue fill), danger (soft red text, red tint on hover), and "on" (blue border and text).
- **Icon button** (`icon-button`): A 1px-bordered 8px-radius square holding one emoji, used in the chat header.

### Chips and badges
**Character:** small capsules that carry one fact each.
- **Token badge** (`token-badge-zero`, `token-badge-paid`): A 99px pill in the chat header. Green when no tokens are used, and amber when real tokens are in use.
- **Pills and counts**: A 99px capsule with a 12% accent tint and a Dusk Blue label, used for step counts and stage markers.
- **Division chips**: A bordered 99px button that turns accent-tinted when selected.

### Cards and lists
**Character:** quiet containers with a Hairline border and no shadow.
- **Report card** (`report-card`): A Night Slate gradient container for `/usage`, help, and roster output in chat. It has a Dusk Blue title and a two-column key and value grid.
- **Selectable card** (`.category-card`, `.pack-card`, `.provider-opt`): A 10 to 12px-radius bordered box. Hover brightens the border, and selected adds a 13% accent tint and a Dusk Blue border.
- **List rows** (`.agent-row`, `.tool-row`, `.crew-row`): Rows separated by a faint hairline, with a 7% accent wash on hover and 13% when selected.

### Inputs and fields
**Character:** recessed wells.
- **Composer field** (`input-composer`): A 42px-minimum textarea on Night Ink, with an inset shadow and an 11px radius. Focus changes the border to Dusk Blue and adds the 2px glow.
- **Text inputs and selects**: Night Ink fill, 1px Hairline border, 8 to 10px radius. Focus changes the border to Dusk Blue.

### Focus
Every control shows a 2px Dusk Blue outline with a 2px offset on keyboard focus (`:focus-visible`, defined in `a11y.css`). Text fields keep their own cue: the border turns Dusk Blue. Houses and HQ are buttons: focus draws the ring in Chalk (Dusk Blue is too faint against the night sky), lifts them 3px, and shows the name tag the way hover does.

### Navigation
- **Dock tabs** (`dock-tab`): Tabs on a wrapping strip, with top corners rounded 10px. Inactive tabs are Fog text on a transparent fill. The active tab is Chalk on Night Slate with a 2px Dusk Blue top rule.
- **Settings nav**: A vertical list in a 216px sidebar with a Fog uppercase title. The active item takes the accent tint.
- **Wizard stepper**: A row of 4px bars, one per stage. Done is green, active is Dusk Blue, and upcoming is a white wash.

### Chat bubbles
- **User bubble** (`bubble-user`): Deep Dusk Blue, white text, right-aligned, with the bottom-right corner cut to 4px.
- **Agent bubble** (`bubble-agent`): Night Slate with a Hairline border, left-aligned, with the bottom-left corner cut to 4px. A blinking block cursor shows streaming.
- **Notice**: A centred, transparent bubble with a dashed Hairline border and Fog text, used for system messages.

### Toasts
`toast`: A Night Slate card at the bottom right with a 12px 30px shadow. Success adds a green border, and error adds a red border.

### Town elements (signature)
**Character:** a handmade scene.
- **House**: A 96px-wide home with a triangular roof in the resident's colour, a chimney that puffs smoke, two lit windows, and a door. Its sign appears above it on hover. At night, a house with an active resident has glowing windows.
- **HQ**: A 280px tower with a Dusk Blue roofline and awning, a blinking red antenna, a glass front that lights up when in use, and a name plate beneath.
- **Resident**: A 30 by 44px figure with an emoji face and a torso in the resident's colour. It walks with a leg-swing and a 2px bob. A speech bubble shows above it, and a green badge pulses while it works.
- **City ticker**: A pill above the street that fades in with a short status line.

### Named Rules
**The Quiet Panel Rule.** Panels never carry scene decoration. Gradients, motion, and glow stay in the town.

## Do's and Don'ts

### Do:
- **Do** separate surfaces with a 1px `#26304a` Hairline before considering a shadow.
- **Do** use Dusk Blue (`#5b8cff`) as the only interaction accent, and tint selected states at about 12 to 14% instead of filling them.
- **Do** keep green for "on, working, or free" and amber for "paid or warning", as in the token badge.
- **Do** use 10px radii for buttons, inputs, and cards, and 99px for every pill and badge.
- **Do** use emoji as icons, to match the residents.
- **Do** keep chrome type between 10.5 and 14px in Segoe UI, and use Consolas for terminal and path text.
- **Do** keep scene effects (clouds, smoke, fireflies, window glow) inside the city.
- **Do** stop the ambient loops (drift, sway, smoke, twinkle, walking) under `prefers-reduced-motion`, and keep changes of state visible.
- **Do** put white text only on `#3b5bd1`, and draw a text field's edge in `#5f6f98`.
- **Do** make anything clickable in the town a real button with a name, a tab stop, and Enter and Space handling.
- **Do** give every field an accessible name, from a visible label where there is one. A placeholder is a hint, not a name. Controls are at least 24px tall (`a11y.css` enforces the floor).
- **Do** make the chat bubble corner nearest the speaker 4px so it points at them.

### Don't:
- **Don't** build agents as rows in a settings-dashboard table. They are residents who live in the town.
- **Don't** add neon glows, bright gradients, or a second accent colour to panels.
- **Don't** use a drop shadow on a surface that sits flat in the layout. Reserve shadows for overlays, popovers, toasts, and the composer lift.
- **Don't** swap the emoji icons for an icon font or an image set.
- **Don't** use a resident's own colour for a control or status.
- **Don't** put white text on `#5b8cff`. It measures 3.2:1.
- **Don't** animate layout properties (`left`, `margin`) for ambient motion. Use `transform` or `translate`.
- **Don't** put gradient or animated decoration inside dock panels, chat, or settings.
- **Don't** add a larger heading size to create hierarchy in a panel. Use weight and the Chalk and Fog contrast instead.
