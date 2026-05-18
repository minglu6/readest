# gstack (frontend)

> **This is a git submodule** at `apps/readest-app/.claude/skills/gstack`, sourced from <https://github.com/garrytan/gstack>.

---

## What it is

A Claude Code skill collection ("gstack") integrated into readest-app's `.claude/skills/`. Provides AI-assisted commands:

- `/plan-ceo-review`, `/plan-eng-review`, `/plan-design-review` — multi-perspective plan reviews
- `/design-consultation` — design system consultation
- `/review`, `/ship` — pre-landing review and ship workflow
- `/browse`, `/qa`, `/qa-only`, `/qa-design-review` — headless browser QA
- `/setup-browser-cookies`, `/retro`, `/document-release` — auxiliary workflows

---

## When you'd modify it

Almost never from readest-app. Skill behavior lives in the upstream repo. To use gstack:

1. Pull the submodule.
2. Run `cd .claude/skills/gstack && ./setup` once (per upstream README) to build the binary and register skills.
3. Invoke via slash commands in a Claude Code session.

---

## Conventions

- **Don't fork skill prompts in-place** — submit issues / PRs to the upstream repo.
- **Don't add Readest-specific skills here** — write a custom skill in `apps/readest-app/.claude/skills/<your-skill>/` outside the submodule.

---

## When in doubt

Check `gstack/AGENTS.md`, `gstack/ARCHITECTURE.md`, and the per-skill READMEs inside the submodule.
