# JobLinked System Diagrams & Flowcharts

Complete visual architecture, data flow, database schema, and role-based user flowcharts for **JobLinked (PESO Santa Maria, Bulacan)**.

## Documents

1. **[01-context-diagram.md](file:///e:/code_ni_hans/peso_project/ERD/01-context-diagram.md)** — Level-0 System Context Diagram and full-stack Frontend ↔ Backend ↔ Database layer map.
2. **[02-data-flow-diagram.md](file:///e:/code_ni_hans/peso_project/ERD/02-data-flow-diagram.md)** — DFD Level 1 across the entire platform plus DFD Level 2 pipelines (Auth/Provisioning, Job Fee Filter + AI Matching, Applications + DB Trigger).
3. **[03-erd.md](file:///e:/code_ni_hans/peso_project/ERD/03-erd.md)** — Master Entity Relationship Diagram (29 tables across `auth` and `public` schemas) plus 4 focused domain ERDs and enum/constraint reference.
4. **[04-user-level-flowcharts.md](file:///e:/code_ni_hans/peso_project/ERD/04-user-level-flowcharts.md)** — Shared auth entry plus end-to-end flowcharts for `job-seeker`, `employer`, and `super-admin` (including custom-role RBAC permissions).
5. **[index.html](file:///e:/code_ni_hans/peso_project/ERD/index.html)** — Interactive browser viewer with tabs and zoom controls for all diagrams.

## Source Grounding

- Frontend router & portals: [src/App.jsx](file:///e:/code_ni_hans/peso_project/src/App.jsx), [src/shared/constants.js](file:///e:/code_ni_hans/peso_project/src/shared/constants.js)
- Express stack & auth: [server/src/app.js](file:///e:/code_ni_hans/peso_project/server/src/app.js), [server/src/ba.js](file:///e:/code_ni_hans/peso_project/server/src/ba.js), [server/src/auth.js](file:///e:/code_ni_hans/peso_project/server/src/auth.js)
- PostgreSQL schema: [db/schema.sql](file:///e:/code_ni_hans/peso_project/db/schema.sql)
