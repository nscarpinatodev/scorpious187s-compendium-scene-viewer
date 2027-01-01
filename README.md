# Scorpious187's Compendium Scene Viewer

Preview a Scene sitting in a compendium **without importing it** — and see the
actual scene, not just its background image.

Right-click any Scene in an open compendium and choose **Preview Scene**. The
window composites the entry the way the canvas would: every Level's background
and foreground, tiles, tokens, drawings, notes, lights, ambient sounds, walls
and regions, each on its own toggleable layer, in a pan/zoom viewport. Previewing
writes nothing to your world.

It can also **move scenes you rarely use out of your world** and into a storage
compendium, then bring them back as they were. See [Scene Storage](#scene-storage).

Everything here is for GMs only. Players get no menu entries and cannot open it.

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

## Scene Storage

Foundry sends every scene in your world to every player when they log in, but only a
short list of what is in a compendium. Moving old maps into a compendium makes logging
in faster.

- **Store Scene**: right-click a scene in the Scenes sidebar. **Store All Scenes** does
  the same for a folder and everything in its subfolders.
- **Bring Back to World**: right-click a scene in the storage compendium, or use the
  button in its preview. The normal Import Scene button makes a copy, as it always has.
- **Scene Storage**: the button at the top of the Scenes sidebar opens a window listing
  what is in your world and what is in storage. Tick several scenes, or a whole folder,
  and move them together.

The first time, it offers to create a compendium called "Scene Storage". That one stays
closed to players even if you turn off the setting described below.

### Finding the right map

The Scene Storage window shows your scenes in their folders, each with its thumbnail, how
many tokens and notes are on it, its size and when it was last viewed. Last viewed dates
are recorded since version 0.3.0. For scenes in storage, it shows when they were stored
instead, and you see their tokens and notes in the preview.

- **Click a map to preview it** beside the window, with everything that is on it. The
  window moves over if that makes room. Previous map and Next map, at the bottom of the
  preview, go through the list as you have it: filtered, sorted, and without the folders
  that are closed.
- **Filter** by the name of a scene or a folder, and click a column heading to sort.
- **Turn off Group by folder** for one list, with the biggest scenes first.
- **Make pictures** appears when scenes in your world have no thumbnail, or one whose file
  is gone, and makes new ones. It cannot for a scene whose map image is missing.

### What comes back

The same scene, with the same ID and everything in it, in the same folder, order and
navigation bar position. Links and teleporters work again. If the folder is gone, it is
made again. Three things are different:

- **It is never made active**, whatever it was before.
- **The GM who brings it back owns it.** Permissions given to other players are not kept.
- **Explored fog of war is lost.** Foundry deletes it along with a scene.

Its thumbnail is kept too. Scenes stored with version 0.3.0 may show none until they are
brought back, because Foundry deleted it along with the scene.

### Before you store a scene

- **Stored scenes keep only the paths to their images and sounds.** The files are not
  copied, so leave map modules installed and image files where they are.
- You are told what will stop working while a scene is stored: teleporters, regions,
  journal links, macros, actors, items, roll tables and Monk's Active Tile Triggers. If a
  teleporter leads to it from another scene, you can store that one too. Macros that find
  a scene by its name are not spotted.
- The active scene, scenes that someone is viewing, and scenes with a combat are refused.
- **Keep the modules a scene uses turned on**, both when storing it and when bringing it
  back. A scene with a region behavior from a module that is off is refused, and Foundry
  drops token data of such a module as the scene comes back.
- Data from an older version of your game system is stored as it is, and brought up to
  date by Foundry when the scene comes back.
- **Sequencer's lasting effects are lost** for tokens in the scene, such as auras and
  lantern glows. Sequencer deletes them along with a scene.

### If something goes wrong

Each scene is copied, both copies are read back from the server and compared, and only
then is the one being moved from deleted. If anything differs, it stays where it was and
you are told what differed. If a move is cut short, the scene is in both places, and the
Scene Storage window offers to finish. Cancel stops after the scene being moved.

Names of stored scenes are part of the list that Foundry sends to every player, as with
any compendium, although it is not shown to them.

## Player access to Scene compendiums

By default the module keeps players out of every Scene compendium in the world, by
setting its ownership to None for players and trusted players. Foundry then hides
the compendium from them and refuses to open it.

- This changes your world's compendium configuration. The previous ownership is
  remembered, and put back if you turn the setting off.
- Turn the setting off *before* disabling the module, or the compendiums stay closed.
- The Scene Storage compendium stays closed even with the setting off.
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
| Go to the previous or next map | Buttons at the bottom (previews opened from Scene Storage) |
| Import the scene | Toolbar import button (compendium scenes) |
| View or activate the scene | Toolbar buttons (world scenes) |
| Bring the scene back to the world | Toolbar button (stored scenes) |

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

```js
const summary = await api.storeScenes(['sceneId1', 'sceneId2']);
await api.bringBackScenes(['sceneId1', 'sceneId2']);
```

Both ask the same questions and make the same checks as the menus. They return
`{moved, skipped, failed, warnings, cancelled}`, where the first four are lists of
`{id, name, reason}`, or `null` if nothing was started. `api.openStorage()` opens the
window.

## Tests

`node tests/run.mjs` runs the storage code against Foundry's own server database and
document code, on throwaway worlds in your temporary folder. It needs Node 24 and an
installed Foundry v14. Set `FOUNDRY_APP` to its `resources/app` folder if it is not in
the usual place.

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
