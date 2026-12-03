# Item textures: source and licence

The inventory item icons (public/mcicons.png, index in public/mcicons.json) are 16x16 textures taken from
**VoxeLibre** (https://github.com/VoxeLibre/VoxeLibre, formerly MineClone2). Per its LEGAL.md
("No non-free licenses are used anywhere"), the textures are based on the **Pixel Perfection** resource pack by
Hugh "XSSheep" Rutland (https://www.planetminecraft.com/texture_pack/131pixel-perfection/), licensed
**Creative Commons Attribution-ShareAlike 4.0** (https://creativecommons.org/licenses/by-sa/4.0/).
Some textures were changed or redone by VoxeLibre contributors (see CREDITS.md in that repo).

- No Mojang or Minecraft assets are used or copied.
- The icons are cropped from the VoxeLibre files unchanged (blocks are drawn as a cube in the app, grass and leaves are colour-tinted at runtime).
- ShareAlike: the icon atlas (mcicons.png) stays under CC BY-SA 4.0. The app code is separate and keeps its own licence.
- Items with no matching texture fall back to simple icons drawn in code (public/app.html, drawIcon).
- Rebuild script and mapping: tools/build-icons.py.
