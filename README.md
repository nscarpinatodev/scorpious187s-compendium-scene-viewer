# Scorpious187's Compendium Scene Viewer

Preview a Scene sitting in a compendium **without importing it** — and see the
actual scene, not just its background image.

Right-click any Scene in an open compendium and choose **Preview Scene**. The
window composites the entry the way the canvas would: every Level's background
and foreground, tiles, tokens, drawings, notes, lights, ambient sounds, walls
and regions, each on its own toggleable layer, in a pan/zoom viewport. Nothing
is written to your world.

Foundry VTT **v14**. Requires
[Scorpious187's Module Library](https://github.com/nscarpinatodev/scorpious187s-lib)
(v0.3.0+) for family theming and update notifications.

## Features

- **Real composite, not a flat image.** Tokens land on their grid squares at
  their true size, tiles at their rotation and alpha, notes with their labels.
  The map you are judging is the map you will get.
- **Level aware.** v14 scenes can have several Levels; when they do, the toolbar
  gets a level picker. Placeables assigned to specific levels follow it.
- **Per-layer toggles.** Turn walls on to see the layout of a dungeon, lights on
  to check the mood, tokens off to look at the bare map. Your choices are
  remembered between previews.
- **Faithful placement.** Level textures are fitted using the same
  anchor/offset/fit/scale maths the canvas uses, so `contain`, `cover` and
  offset backgrounds preview correctly rather than being stretched to the frame.
- **Video maps work.** `.webm`/`.mp4` backgrounds and tiles play in the preview.
- **Wildcard token art resolves.** `goblin*.webp` is browsed to a concrete file
  instead of rendering as a broken image.
- **Grid overlay for any grid type.** Square and both hex orientations are drawn
  from the scene's own grid object, so they line up exactly.
- **Show to players.** GMs get a share control; connected players open the same
  preview. Players who cannot see the compendium get a clear notice instead of a
  broken window.
- **Hidden placeables are GM-only**, drawn dimmed with a dashed outline.

## Controls

| Action | Input |
| --- | --- |
| Pan | Left-drag or middle-drag |
| Zoom | Mouse wheel (zooms toward the cursor) |
| Fit to window | Toolbar fit button |
| Toggle a layer | Toolbar layer buttons |
| Switch level | Toolbar level picker (multi-level scenes only) |
| Show to players | Window header, GM only |

## Settings

- **Close Previous Preview** *(client)* — close any open preview when opening a
  new one.
- **Show Hidden Placeables** *(client, GM)* — include hidden tokens, tiles and
  lights, drawn dimmed. Players never see hidden placeables regardless.
- **Share Layer Selection** *(world)* — when a GM shares a preview, open it on
  players' screens with the GM's layer toggles and level rather than their own.

## API

```js
const api = game.modules.get('scorpious187s-compendium-scene-viewer').api;
const scene = await game.packs.get('my-module.maps').getDocument(sceneId);
await api.openPreview(scene);
```

`openPreview(scene, {readOnly, layers, level})` works on any prepared Scene
document, compendium or world.

## Notes on v14

This module targets Foundry v14 specifically. Two v14 changes matter:

- `Scene#background` / `Scene#foreground` were replaced by the **Levels**
  embedded collection (`Scene#levels`, each with `background`, `foreground` and
  `textures`). The old properties survive only as deprecated shims that read the
  *first* level, so anything built on them silently ignores multi-level scenes.
  This module reads `Scene#levels` directly and falls back to the legacy fields
  only for un-migrated pack data.
- Directory context menus are now extended through the
  `get<DocumentName>ContextOptions` hook fired by
  `DocumentDirectory#_createContextMenus`, and entries use
  `label`/`onClick(event, li)` rather than the old `name`/`callback`. No
  prototype patching is needed or done here.

## Credits

Inspired by BadIdeasBureau's original Scene Viewer and the Kciquehn fork; this
is an independent v14 implementation rather than a fork of either.

MIT licensed.
