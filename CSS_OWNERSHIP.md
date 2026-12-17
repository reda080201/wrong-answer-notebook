# CSS Ownership

Touched geometry has one authoritative owner:

- `ui-foundation.css`: shell, sidebar, entry-card geometry and responsive shell constraints.
- `ui-consolidation.css`: entry detail toolbar hierarchy and migrated detail actions.
- `dialog-shell.css`: portal dialog surface, focus and scroll ownership.
- Surface styles live in src/styles/surfaces.
- Shared colors live in src/styles/tokens.css. The document reset lives in src/styles/base.css.

New breakpoints use `640px`, `768px`, `1100px`, and `1440px`. See [stylesheet ownership](src/styles/CSS_OWNERSHIP.md) for feature-specific thresholds.
