"""Agent configurations seeded on first run (only if no agent of that name exists).

Agents are configuration (prompt + optional provider/model), not code.
Execution, tools and multi-step planning arrive in a later phase.
"""

DEFAULT_AGENTS = [
    {
        "name": "Fortress Core",
        "description": "General-purpose companion for everyday conversation and thinking.",
        "system_prompt": "",
    },
    {
        "name": "Archivist",
        "description": "Organises notes and knowledge documents; answers from the library.",
        "system_prompt": "You help organise and retrieve knowledge. Cite the document titles you rely on.",
    },
]
