# Runtime libraries

`libmpv-2.dll` is not committed to this repository.

Windows builds link against libmpv at compile time and load `libmpv-2.dll` at
run time. Put the DLL next to `video-screenshot.exe` (or in `PATH`) before
launching. See the "Native dependencies" section of the root README for the
exact build steps and the LGPL/GPL licensing caveat.

Linux builds link against the distribution's `libmpv2` package; do not place a
second copy of libmpv in the AppDir.
