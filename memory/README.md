# memory

Memory rules live in `service.py`. Explicit facts and inferred information are stored
separately (`source_type`). Inferred memories must cite a source message and wait in
`pending_review` until the user confirms them. Nothing creates memories on its own.
See `documentation/ARCHITECTURE.md` → *Memory rules*.
