# 2. Electron with a separate backend process

**Decision.** Electron. The backend runs in its own utility process, and the main process restarts it up
to five times, waiting longer each time.

**Why.** Heavy ingestion cannot freeze the window, and a crash of one does not end the other. The window has
no Node.js access, runs sandboxed, and gets four functions from the desktop process.

**Cost.** The app takes about 250 MB on disk, most of it Chromium.
