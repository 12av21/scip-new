# Phase 5C — Department Performance Intelligence

## Schema

Migration 3 created the initial department mapping, report attribution, lifecycle, assignment history, and SLA structures. Migration 4 adds effective dates, active status, mapping history, attribution history, assignment reasons, SLA versions, and calendar-hour basis.

Existing records are not assigned a fabricated historical owner. Migration-derived attributions use `legacy_unknown` and `migration_derived = 1`.

## Mapping rules

- Category mappings have one active department assignment.
- Mapping changes require an admin actor.
- Mapping changes create attribution history where applicable.
- Mapping effective dates and inactive mappings are preserved.
- Manual report attribution is not overwritten by category reattribution.

## Lifecycle events

Lifecycle events are created only by successful business actions. AI assessments are not human responses. Qualifying first human response events include incident human review, officer decisions, inspection logging/verification, and assignment actions.

Report resolution and incident resolution are distinct. Closure and resolution are not interchangeable.

## API

`GET /api/v1/operations/departments/performance`

Supported filters:

- `from`
- `to`
- `departmentId`
- `category`
- `status`
- `page`
- `limit`

The endpoint never returns citizen names, emails, IDs, report descriptions, addresses, or phone numbers. Department officers are restricted to their own department. Officers are restricted to their assigned workload. Analysts, authorities, and admins receive aggregate scope according to existing server-side role rules.

Admin-only endpoints:

- `GET/POST /api/v1/operations/departments/category-mappings`
- `GET/POST/PATCH /api/v1/operations/sla-configs`

## SLA semantics

Phase 5C SLA targets use calendar hours. Calendar-hour basis is explicit and versioned. A configuration is effective only within its effective-from/effective-to interval. Legacy records remain excluded from unsupported response and resolution metrics.

## Limitations

- Median response duration is represented as `null` until a dedicated indexed aggregate is implemented.
- Citizen report volume is not a performance score.
- Department rankings are intentionally not generated.
