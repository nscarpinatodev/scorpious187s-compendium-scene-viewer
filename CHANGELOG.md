# Changelog

## 0.3.0 — 2026-12-31

**Added**

- **Scene Storage:** move scenes you rarely use into a compendium, so that they no longer load for every player at login, and bring them back with the same ID, contents, folder and order. Use Store Scene and Store All Scenes in the Scenes sidebar, and Bring Back to World in the storage compendium or a preview.
- **Safe moves:** each copy is read back from the server and compared before the original is deleted. A move that was cut short can be finished later.
- **Link check:** before storing, see which teleporters, journals, macros and other links will stop working in the meantime.
- **Scene Storage window:** opened from the Scenes sidebar. Lists every scene with its size and when it was last viewed, and moves several at once.
- **For macros:** `storeScenes(ids)` and `bringBackScenes(ids)`.

**Good to know**

- Stored scenes keep only the paths to their images, so leave map modules and image files in place.
- Explored fog of war is lost when a scene is stored, as are Sequencer's lasting effects on its tokens. The GM who brings it back becomes its owner.
- Keep the modules a scene uses turned on when storing it and when bringing it back.

## 0.2.0 — 2026-12-22

**Please read before updating**

- **Players can no longer open Scene compendiums.** The first time a GM loads a world with this version, every Scene compendium in it is closed to players, and so is any added later. To put back the access each one had, turn off "Keep Players Out of Scene Compendiums" in the module settings. Turn it off before disabling the module, or they stay closed.
- **The previewer is for GMs only, and "Show to Players" is gone.** A shared preview could give away walls, hidden names and other GM information, and any player could open one on everyone's screen.

**Added**

- **Import Scene:** a button in the preview that imports the scene you are looking at.
- **Lighting preview:** see the scene at any darkness, lit by its lights and by the lights its tokens carry. Walls, doors and light cones count. It is an approximation, and lights are not animated.
- **Missing images:** art that cannot be loaded is outlined where it should be, and the footer counts it and lists the files.
- **View Scene and Activate Scene:** shown when the preview is of a scene already in your world. Scorpious187's HUD UI 1.12.0 can open those previews from its scene bar and the Scenes tab.

**Fixed**

- Tiles were drawn away from where they belong.
- In scenes with several levels, tokens showed on every level instead of their own.
- Previewing a scene again reuses its window and keeps your zoom and position.
- The preview uses the theme's fonts as well as its colors.

Requires Scorpious187's Module Library 0.4.0 or later.

## 0.1.0 — 2026-08-30

- First release: preview a compendium Scene without importing it, with its levels, tiles, tokens, drawings, notes, lights, sounds, walls and regions as layers to switch on and off.
