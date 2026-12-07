# 0070 — Desktop app icon

Status: accepted.

Settings → General → Language and appearance offers Color and Outline on
macOS. Both choices show the actual bundled artwork. Use the desktop
appearance preference to remember the choice on this Mac and apply it to the
Dock when the main window loads or the selection changes. Existing preferences
default to Color.

The main process accepts only bundled icon IDs from the main window. Color is
also the package icon on all platforms. Finder and installed shortcuts keep
the package icon. The app does not change the bundle or sync the preference
with Maru Server.

Check both choices in the settings UI, including keyboard selection and
restoration after relaunch. Verify the packaged icon formats and the matching
transparent bounds of the two PNGs.
