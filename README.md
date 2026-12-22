# Scorpious187's Compendium Scene Viewer

Preview a Scene sitting in a compendium **without importing it** — and see the
actual scene, not just its background image.

Right-click any Scene in an open compendium and choose **Preview Scene**. The
window composites the entry the way the canvas would: every Level's background
and foreground, tiles, tokens, drawings, notes, lights, ambient sounds, walls
and regions, each on its own toggleable layer, in a pan/zoom viewport. Previewing
writes nothing to your world.

The previewer is for GMs only. Players get no menu entry and cannot open it.

Foundry VTT **v14**. Requires
[Scorpious187's Module Library](https://github.com/nscarpinatodev/scorpious187s-lib)
(v0.4.0+) for family theming and update notifications. With Scorpious187's HUD UI
active, the library also matches the preview to the device you are wearing.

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
- **Hidden placeables included**, drawn dimmed with a dashed outline.
- **Import Scene.** A toolbar button imports the scene you are looking at, exactly
  as the compendium's own Import Entry would.
- **View and Activate.** Previewing one of the world's own scenes offers View Scene
  and Activate Scene instead, which do what they do everywhere else in Foundry.
- **Lighting preview.** See the scene at any darkness level, starting from its own,
  lit by its lights and by lights its tokens carry. Walls, doors, cones and
  activation ranges are respected. It is an approximation: lights are not animated.
- **Missing image warning.** Art that cannot be loaded is outlined in red where it
  should be, and the footer counts it and lists the file paths on hover.

## Player access to Scene compendiums

By default the module keeps players out of every Scene compendium in the world, by
setting its ownership to None for players and trusted players. Foundry then hides
the compendium from them and refuses to open it.

- This changes your world's compendium configuration. The previous ownership is
  remembered, and put back if you turn the setting off.
- Turn the setting off *before* disabling the module, or the compendiums stay closed.
- Scenes inside Adventure compendiums are not covered.
- Foundry's server does not itself check compendium ownership when asked for a
  document, so this does not stop a player who scripts requests from the browser
  console.

## Controls

| Action | Input |
| --- | --- |
| Pan | Left-drag or middle-drag |
| Zoom | Mouse wheel (zooms toward the cursor) |
| Fit to window | Toolbar fit button |
| Toggle a layer | Toolbar layer buttons |
| Switch level | Toolbar level picker (multi-level scenes only) |
| Preview lighting | Toolbar moon button, then the darkness slider |
| Import the scene | Toolbar import button (compendium scenes) |
| View or activate the scene | Toolbar buttons (world scenes) |

## Settings

- **Close Previous Preview** *(client)* — close any open preview when opening a
  new one.
- **Show Hidden Placeables** *(client)* — include hidden tokens, tiles and
  lights, drawn dimmed.
- **Keep Players Out of Scene Compendiums** *(world)* — on by default; see above.

## API

```js
const api = game.modules.get('scorpious187s-compendium-scene-viewer').api;
const scene = await game.packs.get('my-module.maps').getDocument(sceneId);
await api.openPreview(scene);
```

`openPreview(scene, {layers, level})` works on any prepared Scene
document, compendium or world. Scorpious187's HUD UI uses it for the Full preview
button on its scene bar.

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
