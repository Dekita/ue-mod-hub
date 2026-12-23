<div align="center">
    <img style="max-height: 256px; width: auto;" src="resources/images/ue-mod-hub-palworld.png" title="Main Logo" />
    <div class="row" style="margin: 12px;">
        <img src="https://img.shields.io/github/downloads/Dekita/ue-mod-hub/total?style=for-the-badge&logo=github">
        <a class="mx-2" href="https://discord.gg/WyTdramBkm" target="new">
        <img src="https://img.shields.io/discord/1132980259596271657?logo=discord&style=for-the-badge&logoColor=e4e4e4&label=Support%20Server"></a>
        <img src="https://img.shields.io/github/stars/Dekita/ue-mod-hub?style=for-the-badge&logo=apache%20spark&logoColor=e4e4e4">
    </div>
</div>
<hr class="mt-1">

### What is UE Mod Hub
Originally launched as PalHUB Client with support exclusively for Palworld, UE Mod Hub has evolved into the ultimate mod management tool for Unreal Engine games. Designed to simplify modding, it enables players to easily manage their mods and save and load mod collections.

| :exclamation: THIS APP IS IN BETA!! PLEASE REPORT ANY BUGS! |
|---|

<hr class="mt-1">

### Download Link & Install Guides
- [Download Latest Release](https://github.com/dekita/ue-mod-hub/releases/latest)
- [How to Install App](./resources/readme/install.md)
- [Developer Build](./resources/readme/install-dev.md)
<hr class="mt-1">

### UE Mod Hub Features
- Painless Installation 
- Easily Navigable Modern UI 
- Automatically install/uninstall UE4SS modloader for supported games
- Support for PAK & LUA mods, Splash screen images, and BNK movie files
- Guided Setup After Install (w/Automatic Steam Game Path Detection)
- Download & Install Mods From [NexusMods](https://www.nexusmods.com/)
- Effortlessly manage your mod library and active mods with minimal clicks 
- Automatic App Updates (UE Mod Hub will always be the latest version)
- Themes for every supported game, a "Match my game" option that follows the active game, plus UE Mod Hub's own theme
- Optional Minimize to System Tray
- Optional Auto Minimize App on Launch
- Optional Auto Launch App on System Boot
- Linux Support (AppImage, for Steam games running through Proton)
- Mod profiles, and switching mods off and on without downloading them again
- [TO-DO] Optional Auto Play Game on Launch
- [TO-DO] System Notifications
<hr class="mt-1">

### Requirements
- An Unreal Engine game supported by UE Mod Hub (e.g., [Palworld](https://store.steampowered.com/app/1623730/Palworld/)) installed on your machine (Steam or Game Pass versions supported)
- A [NexusMods](https://www.nexusmods.com/) account to download mods via their API
- Windows PC, or Linux with Steam (the AppImage; games run through Proton)

#### Linux notes
- Run the AppImage (`chmod +x` it first). "Mod manager download" links need `xdg-utils` (`xdg-mime`), which most desktops have.
- Games are started through Steam, so a game config needs its Steam app id.
- UE4SS only loads under Proton with this in the game's Steam launch options (the app shows it with a copy button): `WINEDLLOVERRIDES="dwmapi=n,b" %command%`
- Building it yourself on Windows needs Docker: `yarn dist:linux`.
<hr class="mt-1">

### Supported Games
- Black Myth: Wukong
- Final Fantasy VII Remake Intergrade
- Final Fantasy VII Rebirth
- Hogwarts Legacy
- Lockdown Protocol
- Metal Gear Solid: Delta 
- Orcs Must Die! Deathtrap
- Orcs Must Die! 3
- Palworld (including dedicated server support)
- Stellar Blade
- Tekken 8
- The Killing Antidote
- ..More coming soon <3
<hr class="mt-1">

### Technical Details
- [Electron](https://www.electronjs.org/) with [electron-vite](https://electron-vite.org/)
    - [TypeScript](https://www.typescriptlang.org/)
    - [React](https://react.dev/)
    - [Tailwind CSS](https://tailwindcss.com/)
- [Nexus Mods](https://www.nexusmods.com/) (Enables mod downloads/updates) 
- Custom API Endpoint (For User Counts)
<hr class="mt-1">
