# 0025. Use native Liquid Glass for the macOS sidebar backdrop

- Status: accepted
- Date: 2026-12-02
- Related: [spec 0009](../specs/0009-unified-titlebar.md)

## Context

The expanded sidebar needs a background that shows the colors of windows behind
Maru and softens fine detail. Electron's built-in vibrancy materials do not
expose AppKit's Liquid Glass view.

## Decision

Compile a small macOS Node-API module that inserts one regular
`NSGlassEffectView` behind the main window's Electron content. Attach it before
the window is shown and let AppKit resize it as the window changes. The
application's opaque surfaces cover the background wherever glass should not be
visible. A change to theme, material, or sidebar layout does not replace the
view.

Attach the view only when the saved material is Transparent. Solid builds an
opaque window with no glass view and no vibrancy, because a transparent window
with a live backdrop is the leading suspect for whole-window flicker on macOS
while content repaints ([#1631](https://github.com/chaeyn/maru/issues/1631)). Electron fixes
a window's transparency at creation, so the main process saves the material and
a change takes effect on the next launch.

Use active popover vibrancy when the macOS version, SDK, or packaged module
cannot provide the view. The module uses the build Node's headers and the
system AppKit framework. Electron Builder unpacks it as a native binary.

## Consequences

The native view follows the system's appearance and transparency preferences.
An Electron update can affect the native view hierarchy. Verify the backdrop
and the title bar's interaction behavior when updating Electron.
