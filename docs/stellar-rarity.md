# Stellar Awakening and personal rarity

New player actions use one form patch to set ownership, personal rarity 5 and Stellar Awakening together. Removing Stellar leaves rarity unchanged. Guest and Cloud use the same planner and Undo retains the exact prior form.

Historical inconsistent records remain unchanged until the player explicitly selects five stars or changes the Stellar record. The editor explains the discrepancy. Imports, replacements, hydration and shared snapshots remain permissive so older exports and Undo continue to work. The server accepts independently optional fields and does not enforce the new rule globally. Enforcing it there would need a separate compatibility decision for imports, restores, idempotent retries, legacy values and exact Undo.

Shared snapshots expose only the fields selected by the owner. The interface does not derive a hidden personal rarity from Stellar.
