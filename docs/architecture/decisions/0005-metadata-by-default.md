# 5. Metadata by default, with fingerprints

**Decision.** Message text and tool data are off by default. Both the SDK and the project must turn them on.
When content is left out, a fingerprint takes its place: an HMAC with a random key that is kept only in the
memory of the process that made it.

**Why.** Loop detection has to know that two messages are equal, and does not have to know what they say. A
plain hash would not do, because short messages such as "Approved" can be guessed and compared. Without the
random key, that comparison is not possible.

**Cost.** Fingerprints from two runs of a program cannot be compared, so a loop that spans a restart is
missed. A fingerprint still reveals that two messages were equal.
