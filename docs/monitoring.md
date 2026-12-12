# Monitoring and database flags

The API exposes Prometheus text format on /metrics only when METRICS_TOKEN is a separate 64-hex secret. A missing token disables the endpoint; invalid authorization returns 401. Configure your collector with the same Bearer token using a private credentials file. Never place it in the frontend, scrape URL, source or dashboard JSON. Query the Render API directly over verified HTTPS, not the frontend CDN.

infra/monitoring/prometheus.yml is an example collector configuration. Replace its target with the actual Render hostname, mount alerts.yml, and supply a read-only credentials file accessible only to the collector user. Use a separately managed Prometheus/Grafana service or Grafana Cloud collector; these files do not create a paid monitoring service. Configure an Alertmanager/contact point and test delivery in your monitoring account before relying on alerts. Notification channels are deliberately not hard-coded to a personal email address.

Import grafana-dashboard.json and select the intended Prometheus datasource. The dashboard shows request rate, 5xx ratio, p95 latency, queue states, overdue age, last-hour notification success/states, and database availability. Counters reset when the API restarts; rate() handles those resets. HTTP samples use seconds and cumulative histogram buckets including +Inf. HTTP metrics exclude health/readiness/scrapes and cap distinct label combinations at 251 including overflow.

Labels contain only registered route templates, fixed method/status values, and fixed queue/provider/state names. No tenant IDs, emails, phone numbers, tokens, URLs, query strings or message text are exported. Metrics are aggregate across tenants and intended only for operators. Queue states are gauges; old completed records can remain until retention cleanup. Overdue age ignores future reminder schedules and future retry attempts. The last-hour notification gauge describes jobs created during that hour and their current state; sent means provider accepted, not confirmed handset delivery. Mock success is reported separately and excluded from the real Meta failure alert.

Alert rules cover unreachable API, unavailable database, sustained 5xx ratio, latency, dead letters, stalled queues and real Meta failure ratios. Thresholds are starting points for a small deployment, not production capacity guarantees. Configure backup/storage/CPU alarms in Render too. On an alert, use sanitized request IDs and fixed error codes, verify worker leases and consent, and avoid blindly retrying messages: provider acceptance followed by a crash can produce at-least-once duplicates.

## Feature flags

The existing feature_flags table stores each wedding's expense_charts choice as a validated {enabled:boolean} value, with updater, timestamps and an audit record. An absent setting defaults to visible charts. Wedding members may read their wedding's choice. Only a current owner can change it, under the same transaction lock as membership changes.

Settings exposes the switch; Expenses reads the shared query cache. It changes chart presentation only. Totals, records, authorization, reminders and reports do not depend on it. Global arbitrary flags are not exposed through this API. The fixed allowlist and strict schema prevent users injecting arbitrary configuration, another wedding ID or new behavior.

GET /api/weddings/:weddingId/flags returns {expenseCharts:boolean}.
PUT /api/weddings/:weddingId/flags/expense_charts accepts exactly {enabled:boolean}.
