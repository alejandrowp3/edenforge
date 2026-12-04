# EdenForge engineering principles

- Ship working, independently deployable vertical slices. Prefer framework conventions and keep the project deployable.
- Keep planning and documentation lean. Use focused tests for data integrity and other concrete regressions.
- Keep player data in Zustand, fetched catalogs in TanStack Query, temporary input in React, appearance in next-themes, and shared snapshots in the URL.
- Preserve stable form and identity IDs. Validate imported data, stored collections, and shared links before use.
- Keep private research and assets with unresolved redistribution rights outside public builds and Git. Record provenance and permission for public assets.
- Make ownership registration fast and accessible on small screens. Respect keyboard input and reduced motion.
- Use Node.js 24 and pnpm 10. Check peer compatibility and run lint, type checks, focused tests, and a production build before release.
- Build UI with the EdenForge Design System: semantic tokens and the shared components described in `docs/design-system.md`. Edit `src/styles/edenforge.tokens.json` and run `pnpm tokens:build` instead of hard-coding colors, and reuse existing components before adding new ones.
