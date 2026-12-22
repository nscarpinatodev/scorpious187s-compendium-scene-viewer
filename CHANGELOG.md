# Changelog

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
