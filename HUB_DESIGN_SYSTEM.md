# Self-Study Hub design system

Reference implementation: targeted homework preparation and final preview in
`src/homework/centre.js`, with scoped styles in `homework.css`. These extend,
rather than replace, the established Student Progress warm overview and `theme.css`.
The Hub navigation, existing data contracts and ordinary Homework Centre are unchanged.

## Visual language

| Role | Actual token / value |
|---|---|
| Warm educational canvas | `#fff8f4` (Student Progress warm overview) |
| Heading / body | `#103440` / `#45616e` |
| Surface / separator | `#ffffff` / `#dce6e8` |
| Primary action / hover | `#087f83` / `#0e5f61` |
| Recipients | `#177eb0` icon, `#e2f2ff` tint, `#174861` text |
| Vocabulary and recorded mastery | `#17603f` text, `#def3e8` tint, `#17865f` check |
| Foundation and practice | `#83550b` text, `#fff0d2` tint |
| Extension | `--c-violet` #6556c9 / `--c-violet-soft` #f2efff |
| Secondary / insufficient evidence | neutral `#45616e`, `#f4f6f7` |
| Destructive | `--c-danger-ink` #8b3d35 / `--c-danger-soft` #fff4f2 |
| Keyboard focus | `--c-blue` #2e73d6 |

Use the established Inter/system font stack, not external fonts. Headers are
1.55–2.35rem, weight 800, with tight tracking; section headings 1.17rem/750;
metric figures 2–2.75rem/800 (tabular numerals); body .84–.95rem/500–550;
supporting labels .78–.85rem. Use a restrained 4/8/10/12/14/18/20px spacing
rhythm, 14px desktop / 10px mobile section gaps, white 18px-radius surfaces,
light separators and subtle `#153b4808` shadows. Avoid nested cards and
decorative gradients. Existing educational artwork (homework/create-v1.svg)
is compact in the header, hidden at narrow widths; reuse the Hub line icons.

## Components

- Header: return action, recognizable clipboard icon, dark heading, class and
  pathway, labelled semantic evidence badge. Review stage explicitly says not
  published. Avoid alternate navigation systems.
- Assignment summary: three reusable pastel tiles with icon, large number, label
  and concise supporting text. Counts are actual validated state, not examples.
- Recipients: wrapping pills, person icon, full names, subtle removal cross.
  Historical mastery has evidence-backed green marker and accessible label;
  current practice recommendation remains primary. Keep revision disclosure.
  Read-only pills are static list items without removal controls.
- Vocabulary: four-column desktop / three-column intermediate / two-column
  mobile grid. Selected targets have green tint and native checked input.
  Unselected/unsupported targets are neutral; native disabled state remains.
  Preview uses static list items and checkmarks, never interactive checkboxes.
  Bound large lists with scrollable regions; all names and terms remain accessible.
- Settings: coherent right column, clear labels, 44px inputs, optional
  instructions collapsed. China-time deadline preserved. Review uses a compact
  definition list; values wrap without truncation.
- Actions: sticky footer, teal primary button, outlined secondary controls,
  red text only for destructive actions. Publication remains explicit and only
  on review. Editing preserves the draft; cancel/discard retains confirmation.
- Interaction: 130ms transitions, subtle hover tint, pressed scale .975,
  3px focus outline, disabled affordance; reduced motion removes transforms
  and transitions. Native form semantics, accessible names, scroll margins and
  responsive layout avoid obscuring focused controls. No colour-only meaning.

Apply these patterns locally before considering any site-wide change; do not
introduce new brand fonts, external libraries, oversized banners, arbitrary
colours, hard-coded data or changes to evidence semantics.
