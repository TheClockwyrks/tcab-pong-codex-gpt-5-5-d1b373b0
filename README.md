# Carom

Carom is a neon top-down paddle duel for the browser. Two paddles rally a glowing ball around fixed midfield obstacles, and paddle motion at impact adds spin that curves the ball after contact.

## Install

```bash
npm ci
```

## Development

```bash
npm run dev
```

Vite serves the game locally and reloads source changes.

## Production Build

```bash
npm run build
```

The static site is written to `dist/`. Serve that directory at the root of any static file server to play the production build.

## Controls

- Menus: `Up`/`Down` or `W`/`S` changes selection, `Enter` or `Space` confirms, `Esc` goes back.
- Solo: left paddle uses `W`/`S` or `Up`/`Down`; the right paddle is AI controlled.
- Versus: left paddle uses `W`/`S`; right paddle uses `Up`/`Down`.
- Match: `Esc` or `P` pauses.
- Audio: `M` toggles mute.
- Debug overlay: backtick toggles the read-only simulation overlay.

The game exposes `window.__carom` for deterministic automation and debugging. It supports resetting with a seed, fixed-step simulation, direct match setup, paddle and ball posing, keyboard injection, and snapshots of the live state.
