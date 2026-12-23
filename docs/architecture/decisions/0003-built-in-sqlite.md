# 3. Node's built-in SQLite

**Decision.** Use `node:sqlite` and not a native module such as `better-sqlite3`.

**Why.** Electron 45 includes Node.js 24, which has it. Without native code there is nothing to compile for
each system and Electron version, which is the most common way for an Electron build to break.

**Cost.** Node.js still marks the module as experimental, so an upgrade could change it. All use is in one
file behind the `Repository` interface, and storage has its own tests.
