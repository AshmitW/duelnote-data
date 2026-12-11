# duelnote-data

The pipeline that builds Duelnote's data packs: the game data, damage calculator bundle, sample sets, usage statistics, screen layouts and corrections the app downloads.

> **Status:** packs are rebuilt nightly and published as the assets of the rolling `packs` release, which Duelnote downloads and checks.

## How it works

A GitHub Actions workflow downloads the upstream sources, builds the calculator bundle, converts everything to Duelnote's pack format, splits it into shards by type, source, format and month, writes a manifest with SHA-256 checksums and signs it with ed25519. Packs are published as assets of one rolling release that is replaced on each run.

Packs never contain game images or icons, personal data, or app code other than the calculator bundle.

The pack format is plain JSON shards plus a signed manifest, so anyone can run their own community source.

## Building locally

Needs Node.js 24, git and esbuild on `PATH`.

```sh
node pipeline/keygen.mjs dev.key > dev.pub   # once: a key for local builds
node pipeline/build.mjs --out out --work work --key dev.key
```

`out/` then holds the shards, `manifest.json` and its signature `manifest.json.sig`. The official key lives only in this repository's Actions secrets.

## Sources

| Pack | Source | Licence |
|---|---|---|
| Game data | Showdown (`data/mods/champions`) | MIT |
| Learnsets | Showdown (`data/mods/champions/learnsets.ts`), pinned to a commit | MIT |
| Calculator | Smogon damage-calc, built from master | MIT |
| Sample sets | Smogon damage-calc sets | MIT |
| Usage statistics | smogon.com/stats (Pikalytics to follow) | Fetched at most daily |
| Layout profiles, corrections | Made by this project | GPL-3.0-or-later |

Unofficial fan-made tool. Not affiliated with or endorsed by the game's makers.

## Licence

The pipeline code is GPL-3.0-or-later. Converted data keeps the licence of its source.
