# MEM-03 Membership levels

- `/o/[slug]/levels` lists the org's levels; owners and admins create, edit, reorder (up/down) and archive them. Validation lives in `src/lib/domain/membership-level.ts`; data access in `src/lib/levels.ts`.
- **Member limit:** trigger `members_check_level_capacity` refuses to give a seat (`pending_payment`, `active`, `grace`, `suspended`) on a level whose `max_members` seats are all taken, raising SQLSTATE `ML001` with a message naming the limit (`The level "X" is full: it allows at most 2 members.`). `applied` members do not hold a seat yet, so the refusal happens at approval. Detect it with `isLevelFullError()`.
- **Archive, never delete:** `active = false` hides a level from the join page and level pickers (use `getSelectableLevels()`); members already on it keep it and can still renew. Putting a new member on an archived level raises `ML002` (`isLevelArchivedError()`). There is no delete policy.

## SQL tests

- `membership_levels.test.sql`: who may read and write membership levels (owner/admin write; treasurer and member read only; anon sees active levels only).
- `membership_levels_complete.test.sql`: the member limit, archiving, level order and the DB field rules.
