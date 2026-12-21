# UI work in YT Intelligence

For tasks in `apps/web`, use the most relevant project skill from `.agents/skills`. Read its `SKILL.md` before applying it. Use `emil-design-eng` for general interface polish when no narrower skill fits.

- For design alternatives, use `prototype` with the same sample data across variants. Keep preview-only requests separate from deployment.
- For Live Chat and message history, use `break-ui` to check long handles, stream titles, emoji, multilingual messages and missing avatars. Use `fix-layout-shift` when new messages cause unexpected scrolling.
- For small screens and touch controls, use `mobile-native`. Check the browser layout and Android wrapper when applicable.
- For motion, use `review-animations` or `animation-performance`. Check reduced motion and whether the live feed remains easy to follow during bursts.

Use synthetic messages for demos. Keep private chat records, login credentials and server keys out of examples and commits.
