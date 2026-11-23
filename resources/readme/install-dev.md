
### How to install (development)
| :exclamation: Node.js 22+ and Yarn are required for development |
|---|
<hr class="mt-1">

#### Clone Repository

```
git clone https://github.com/dekita/ue-mod-hub
cd ./ue-mod-hub
```
<hr class="mt-1">

#### Install Dependencies

```
yarn
```
<hr class="mt-1">

#### Run Development Mode

```
# the full app (uses a separate "UE Mod Hub (dev)" profile)
yarn dev

# the interface alone in a browser, against mock data (http://localhost:5199)
yarn dev:web
```
<hr class="mt-1">

#### Checks

```
# type-check, lint and run the tests
yarn validate
```
<hr class="mt-1">

#### Build

```
# build and package an installer into ./release
yarn dist
```
<hr class="mt-1">

#### Project layout

| Path | What lives there |
|---|---|
| `src/shared` | Types and the IPC contract (`contract.ts`) shared by every process |
| `src/main` | Main process: mods engine, games, mod loader, Nexus, settings, app shell |
| `src/preload` | The sandboxed bridge exposed to the interface as `window.api` |
| `src/renderer` | The React interface |
<hr class="mt-1">
