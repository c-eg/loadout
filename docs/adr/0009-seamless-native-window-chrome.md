# Seamless Unified Top Bar with Platform-Native Window Controls

Loadout replaces the default OS title bar and application menu bar with a single unified sticky top bar flush to the top edge of the window (`titleBarStyle: "hiddenInset"` with centered `trafficLightPosition` on macOS; `titleBarStyle: "hidden"` with a transparent, theme-synced `titleBarOverlay` on Windows and Linux). This eliminates chunky system chrome while keeping native OS window ergonomics intact across all three platforms.

## Considered Options

- **Fully frameless window (`frame: false`) with custom HTML window buttons**: Rejected because it forfeits native Windows 11 Snap Layouts on maximize hover, native window rounding/animations, and native macOS traffic-light and window-tiling behavior, while requiring custom window-state IPC and per-platform button styling.
- **Keep the default OS title bar and menu bar**: Rejected because Electron's default Windows/Linux menu bar and system title bar waste vertical space and make the app feel generic rather than purpose-built.

## Consequences

- The main process must keep `BrowserWindow` background color and `titleBarOverlay` symbol colors synchronized with the active Light/Dark appearance (including System theme changes) so window controls remain readable and dark mode never flashes white on launch.
- The renderer's unified top bar must reserve non-interactive safe padding for platform window controls (left on macOS, right on Windows/Linux), apply drag/no-drag regions cleanly, and place page scrolling strictly below the sticky top bar.
- Removing the visible menu bar on Windows and Linux requires keeping essential edit/clipboard shortcuts working (and keeping standard macOS application/Edit menu roles intact on macOS).
