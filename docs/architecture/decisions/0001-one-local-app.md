# 1. One local app, not services

**Decision.** One repository with small packages and one app. No Docker, cloud or accounts.

**Why.** The first users are individual developers who should be able to install and open it. Packages keep
the protocol, rules and storage apart, so a team server can reuse them later.

**Cost.** A team cannot share one instance yet. The backend refuses to listen on anything but `127.0.0.1`.
